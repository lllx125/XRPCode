import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import websocket from "@fastify/websocket";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentEvent, AgentModel, Chat } from "@xrpcode/core";

// esbuild bundles instructions.md as text; Vitest cannot load it, so stand in for it.
vi.mock("../../../app/src/agent/instructions.md", () => ({ default: "Robot {name} {slug} {model}. Skip {systemPaths}. Root {syncRoot}." }));

import { errorHandler } from "../../../app/src/errors";
import { agentRoutes } from "../../../app/src/agent/api";
import { ApprovalBroker } from "../../../app/src/agent/approvals";
import { AgentBridge, buildInstructions, projectInstructions } from "../../../app/src/agent/bridge";
import { ChatStore } from "../../../app/src/agent/chats";
import type { LocalImage } from "../../../app/src/agent/providers/base";

const ROBOT = "00000000000a1b2c";

/** Provider stub: `send` emits `reply` and then waits until `release()` when `hold` is set. */
function fakeProvider(id: "codex" | "claude") {
  let release: () => void = () => undefined;
  const p = {
    id,
    label: id,
    hold: false,
    sent: [] as { model: string | null | undefined; text: string; images?: LocalImage[] }[],
    models: async (): Promise<AgentModel[]> => [{ id: "m1", label: "Model 1", isDefault: true }],
    started: [] as { cwd: string; instructions: string; mcpUrl: string }[],
    canInstall: false,
    status: async () => ({
      id, label: id, installed: true, version: "1.0.0", needsUpdate: false, canInstall: p.canInstall,
      installing: false, installError: null, signedIn: true, account: "me", loginPending: false, message: null,
    }),
    startChat: async (_c: Chat, cwd: string, instructions: string, mcpUrl: string) => {
      p.started.push({ cwd, instructions, mcpUrl });
      return "sess-" + id;
    },
    send: async (c: Chat, text: string, emit: (e: AgentEvent) => void, images?: LocalImage[]) => {
      p.sent.push({ model: c.model, text, images });
      emit({ type: "assistant", text: "reply" });
      if (p.hold) await new Promise<void>((r) => (release = r));
      emit({ type: "turn_end", reason: "done" });
    },
    interrupt: async () => release(),
    resolveApproval: vi.fn(async () => undefined),
    onStatus: () => undefined,
    close: async () => undefined,
    install: vi.fn(async () => undefined),
    login: vi.fn(async () => ({ verificationUrl: "https://device", userCode: "CODE-1" })),
    cancelLogin: vi.fn(async () => undefined),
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
  validate = vi.fn(async (k: string) => k === "good");
  app = Fastify();
  app.setErrorHandler(errorHandler);
  await app.register(websocket);
  await app.register(agentRoutes({ bridge, store, providers, validateKey: validate }), { prefix: "/api/agent" });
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
  it("GET /providers lists the full ProviderInfo of each wired provider", async () => {
    const r = (await get("/providers")).json();
    expect(r.map((p: { id: string }) => p.id)).toEqual(["codex", "claude"]);
    expect(r[0]).toEqual({
      id: "codex", label: "codex", installed: true, version: "1.0.0", needsUpdate: false, canInstall: false,
      installing: false, installError: null, signedIn: true, account: "me", loginPending: false, message: null,
    });
  });

  it("POST /providers/:id/install starts the install (202) only when installable", async () => {
    expect((await post("/providers/claude/install")).json().code).toBe("not_installable");
    expect((await post("/providers/codex/install")).statusCode).toBe(400); // canInstall false
    codex.canInstall = true;
    expect((await post("/providers/codex/install")).statusCode).toBe(202);
    expect(codex.install).toHaveBeenCalledTimes(1);
    expect((await post("/providers/nope/install")).statusCode).toBe(404);
  });

  it("codex login returns the device code; an API key signs in; cancel is 204", async () => {
    expect((await post("/providers/codex/login")).json()).toEqual({ verificationUrl: "https://device", userCode: "CODE-1" });
    await post("/providers/codex/login", { apiKey: "sk-1" });
    expect(codex.login).toHaveBeenLastCalledWith({ apiKey: "sk-1" });
    expect((await post("/providers/codex/login/cancel")).statusCode).toBe(204);
    expect(codex.cancelLogin).toHaveBeenCalled();
    delete (claude as Partial<typeof claude>).login; // Claude has no sign-in button
    expect((await post("/providers/claude/login")).json().code).toBe("not_supported");
  });

  it("the Claude API key is validated", async () => {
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

  it("a second message while a turn runs interrupts it and then runs (#197)", async () => {
    codex.hold = true;
    const chat = await newChat();
    await post(`/chats/${chat.id}/messages`, { text: "one" });
    await vi.waitFor(() => expect(codex.sent).toHaveLength(1));
    codex.hold = false; // only the first turn waits for `interrupt`
    expect((await post(`/chats/${chat.id}/messages`, { text: "two" })).statusCode).toBe(202);
    await vi.waitFor(async () => {
      const { events } = (await get(`/chats/${chat.id}`)).json() as { events: AgentEvent[] };
      expect(events.map((e) => e.type)).toEqual(["user", "assistant", "turn_end", "user", "assistant", "turn_end"]);
      const at = events.map((e) => e.at!);
      expect(at.every((t, k) => k === 0 || t > at[k - 1]!)).toBe(true); // strictly increasing
    });
    expect(codex.sent.map((m) => m.text)).toEqual(["one", "two"]);
  });

  it("stores the images of a message, serves them and hands them to the provider (#193)", async () => {
    const chat = await newChat();
    const data = Buffer.from("png-bytes").toString("base64");
    expect((await post(`/chats/${chat.id}/messages`, { text: "", images: [{ mime: "image/png", data }] })).statusCode).toBe(202);
    await vi.waitFor(() => expect(codex.sent).toHaveLength(1));
    const [image] = codex.sent[0]!.images!;
    expect(image).toMatchObject({ mime: "image/png" });
    expect(existsSync(image!.path)).toBe(true);
    const { events } = (await get(`/chats/${chat.id}`)).json();
    const served = await get(`/chats/${chat.id}/images/${events[0].images[0].name}`);
    expect(served.body).toBe("png-bytes");
    expect((await get(`/chats/${chat.id}/images/..%2F..%2Fsecret`)).statusCode).toBeGreaterThanOrEqual(400);
    expect((await post(`/chats/${chat.id}/messages`, { text: "x", images: [{ mime: "image/svg+xml", data }] })).json().code).toBe("bad_image");
    expect((await post(`/chats/${chat.id}/messages`, { text: "", images: [] })).statusCode).toBe(400);
    expect((await post(`/chats/${chat.id}/messages`, { text: "x", images: Array(5).fill({ mime: "image/png", data }) })).statusCode).toBe(400);
    await app.inject({ method: "DELETE", url: `/api/agent/chats/${chat.id}` });
    expect(existsSync(image!.path)).toBe(false);
  });

  it("lists models and keeps the one picked for a chat (#181)", async () => {
    expect((await get("/providers/codex/models")).json()).toEqual([{ id: "m1", label: "Model 1", isDefault: true }]);
    codex.models = async () => Promise.reject(new Error("offline"));
    expect((await get("/providers/codex/models")).json()).toEqual([]);
    const chat: Chat = (await post("/chats", { robotId: ROBOT, provider: "codex", model: "m1" })).json();
    expect(chat.model).toBe("m1");
    const patch = (payload: object) => app.inject({ method: "PATCH", url: `/api/agent/chats/${chat.id}`, payload });
    expect((await patch({ model: "m2" })).json().model).toBe("m2");
    await post(`/chats/${chat.id}/messages`, { text: "go" });
    await vi.waitFor(() => expect(codex.sent[0]).toMatchObject({ model: "m2" }));
    expect((await patch({ model: null })).json().model).toBeNull();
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
    expect(JSON.parse(first)).toEqual({ type: "user", text: "hello", at: expect.any(Number) });
    codex.release();
    ws.terminate();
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

describe("projectInstructions (#184)", () => {
  it("adds the project's instruction files once each, in order", async () => {
    const folder = mkdtempSync(join(tmpdir(), "agent-project-"));
    expect(await projectInstructions(folder)).toBe("");
    writeFileSync(join(folder, "GEMINI.md"), "Be brief.");
    writeFileSync(join(folder, "AGENTS.md"), "Use tabs.\n");
    writeFileSync(join(folder, "CLAUDE.md"), "Use tabs.");
    const text = await projectInstructions(folder);
    expect(text).toContain("## Project instructions");
    expect(text.indexOf("### AGENTS.md\n\nUse tabs.")).toBeGreaterThan(0);
    expect(text).not.toContain("### CLAUDE.md");
    expect(text.indexOf("### GEMINI.md\n\nBe brief.")).toBeGreaterThan(text.indexOf("Use tabs."));
    rmSync(folder, { recursive: true, force: true });
  });
});
