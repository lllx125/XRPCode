import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import websocket from "@fastify/websocket";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentEvent, Chat } from "@xrpcode/core";

// esbuild bundles instructions.md as text; Vitest cannot load it, so stand in for it.
vi.mock("../../../app/src/agent/instructions.md", () => ({ default: "Robot {name} {slug} {model}. Skip {systemPaths}. Root {syncRoot}." }));

import { errorHandler } from "../../../app/src/errors";
import { agentRoutes } from "../../../app/src/agent/api";
import { ApprovalBroker } from "../../../app/src/agent/approvals";
import { AgentBridge, buildInstructions } from "../../../app/src/agent/bridge";
import { ChatStore } from "../../../app/src/agent/chats";
import { Integrations } from "../../../app/src/agent/integrations";

const ROBOT = "00000000000a1b2c";

/** Provider stub: `send` emits `reply` and then waits until `release()` when `hold` is set. */
function fakeProvider(id: "codex" | "claude") {
  let release: () => void = () => undefined;
  const p = {
    id,
    label: id,
    hold: false,
    started: [] as { cwd: string; instructions: string; mcpUrl: string }[],
    status: async () => ({ installed: true, signedIn: true, account: "me", message: null }),
    startChat: async (_c: Chat, cwd: string, instructions: string, mcpUrl: string) => {
      p.started.push({ cwd, instructions, mcpUrl });
      return "sess-" + id;
    },
    send: async (_c: Chat, _t: string, emit: (e: AgentEvent) => void) => {
      emit({ type: "assistant", text: "reply" });
      if (p.hold) await new Promise<void>((r) => (release = r));
      emit({ type: "turn_end", reason: "done" });
    },
    interrupt: async () => release(),
    resolveApproval: vi.fn(async () => undefined),
    onStatus: () => undefined,
    close: async () => undefined,
    login: vi.fn(async () => ({ authUrl: "https://auth" })),
    release: () => release(),
  };
  return p;
}

let app: FastifyInstance;
let dir: string;
let codex: ReturnType<typeof fakeProvider>;
let claude: ReturnType<typeof fakeProvider>;
let validate: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "agent-api-"));
  const store = new ChatStore(dir);
  codex = fakeProvider("codex");
  claude = fakeProvider("claude");
  const approvals = new ApprovalBroker(store);
  const summary = { id: ROBOT, shortId: "a1b2c", name: "alice", model: "XRP", transports: {}, best: null, connection: null, running: null, lastSeen: 1 };
  const manager = { summaries: () => [summary], session: () => null, onSession: () => () => undefined };
  const workspaces = {
    path: async () => "/tmp/ws/alice",
    syncDir: async () => "/tmp/ws/alice",
    info: async () => ({ path: "/tmp/ws/alice", syncRoot: "." }),
    workspace: async () => ({}) as never };
  const providers = { codex, claude } as never;
  const bridge = new AgentBridge(store, providers, approvals, workspaces, manager);
  const integrations = new Integrations({ codexPath: () => null, find: async () => null });
  validate = vi.fn(async (k: string) => k === "good");
  app = Fastify();
  app.setErrorHandler(errorHandler);
  await app.register(websocket);
  await app.register(agentRoutes({ bridge, store, providers, integrations, validateKey: validate }), { prefix: "/api/agent" });
  await app.ready();
});
afterEach(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

const post = (url: string, payload?: unknown) => app.inject({ method: "POST", url: "/api/agent" + url, payload: payload as never });
const get = (url: string) => app.inject({ method: "GET", url: "/api/agent" + url });
const settle = () => new Promise((r) => setTimeout(r, 20));

async function newChat(provider: "codex" | "claude" = "codex"): Promise<Chat> {
  return (await post("/chats", { robotId: ROBOT, provider })).json();
}

describe("agent routes", () => {
  it("GET /providers", async () => {
    const r = await get("/providers");
    expect(r.json()).toEqual([
      { id: "codex", label: "codex", installed: true, signedIn: true, account: "me", message: null },
      { id: "claude", label: "claude", installed: true, signedIn: true, account: "me", message: null },
    ]);
  });

  it("codex login and the Claude API key", async () => {
    expect((await post("/providers/codex/login")).json()).toEqual({ authUrl: "https://auth" });
    const bad = await post("/providers/claude/api-key", { apiKey: "nope" });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().code).toBe("invalid_api_key");
  });

  it("chat CRUD", async () => {
    const chat = await newChat();
    expect(chat).toMatchObject({ robotId: ROBOT, provider: "codex", policy: "ask" });
    expect((await get(`/chats?robotId=${ROBOT}`)).json()).toHaveLength(1);
    expect((await get(`/chats/${chat.id}`)).json()).toEqual({ chat, events: [] });
    const patched = await app.inject({ method: "PATCH", url: `/api/agent/chats/${chat.id}`, payload: { title: "T", policy: "allow_robot_actions" } });
    expect(patched.json()).toMatchObject({ title: "T", policy: "allow_robot_actions" });
    expect((await app.inject({ method: "DELETE", url: `/api/agent/chats/${chat.id}` })).statusCode).toBe(204);
    expect((await get(`/chats/${chat.id}`)).statusCode).toBe(404);
  });

  it("a message starts the provider chat in the workspace and stores the history", async () => {
    const chat = await newChat();
    expect((await post(`/chats/${chat.id}/messages`, { text: "hello" })).statusCode).toBe(202);
    // Wait for the whole turn (a fixed delay is too short on a loaded test run).
    await vi.waitFor(async () => {
      const detail = (await get(`/chats/${chat.id}`)).json();
      expect(detail.events.map((e: AgentEvent) => e.type)).toEqual(["user", "assistant", "turn_end"]);
      expect(detail.chat.providerSession).toBe("sess-codex");
    });
    expect(codex.started[0]).toMatchObject({ cwd: "/tmp/ws/alice", mcpUrl: expect.stringContaining(`/mcp?chat=${chat.id}`) });
    expect(codex.started[0].instructions).toContain("alice");
  });

  it("a second message while a turn runs is 409", async () => {
    codex.hold = true;
    const chat = await newChat();
    await post(`/chats/${chat.id}/messages`, { text: "one" });
    const second = await post(`/chats/${chat.id}/messages`, { text: "two" });
    expect(second.statusCode).toBe(409);
    expect(second.json().code).toBe("turn_running");
    expect((await post(`/chats/${chat.id}/interrupt`)).statusCode).toBe(204);
    // The turn ends asynchronously after the interrupt (history writes first); under a
    // loaded test run that can take longer than one `settle()`, so wait up to 2 s.
    let third = 409;
    for (let i = 0; i < 100 && third === 409; i++) {
      await settle();
      third = (await post(`/chats/${chat.id}/messages`, { text: "three" })).statusCode;
    }
    expect(third).toBe(202);
  });

  it("approval decisions reach the provider that asked", async () => {
    const chat = await newChat();
    codex.send = async (_c, _t, emit) => {
      emit({ type: "approval_request", requestId: "r1", kind: "command", summary: "ls", detail: "" });
      await new Promise((r) => setTimeout(r, 30));
      emit({ type: "turn_end", reason: "done" });
    };
    await post(`/chats/${chat.id}/messages`, { text: "go" });
    await settle();
    expect((await post("/approvals/r1", { decision: "accept" })).statusCode).toBe(204);
    expect(codex.resolveApproval).toHaveBeenCalledWith("r1", "accept");
    expect((await post("/approvals/r1", { decision: "maybe" })).statusCode).toBe(400);
  });

  it("the events socket replays the turn in progress to a late subscriber", async () => {
    codex.hold = true;
    const chat = await newChat();
    await post(`/chats/${chat.id}/messages`, { text: "hello" });
    await settle();
    const ws = await app.injectWS(`/api/agent/chats/${chat.id}/events`);
    const first = await new Promise<string>((resolve) => ws.once("message", (d) => resolve(String(d))));
    expect(JSON.parse(first)).toEqual({ type: "user", text: "hello" });
    codex.release();
    ws.terminate();
  });

  it("integrations routes", async () => {
    const info = (await get("/integrations")).json();
    expect(info.codex).toEqual({ installed: false, registered: false });
    expect(info.commands.codex).toContain("codex mcp add xrpcode");
    expect((await post("/integrations/vim/register")).statusCode).toBe(404);
    expect((await post("/integrations/codex/register")).json().code).toBe("cli_not_installed");
  });
});

describe("buildInstructions", () => {
  it("fills the template variables", () => {
    const text = buildInstructions({ name: "alice", slug: "alice-a1b2c", model: "XRP", syncRoot: "robot" });
    expect(text).toContain("Robot alice alice-a1b2c XRP.");
    expect(text).toContain("Root robot.");
    expect(text).not.toContain("{");
  });
});
