import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentEvent, Chat } from "@xrpcode/core";
import { AcpClient, AntigravityProvider, type CommandResult } from "../../../app/src/agent/providers/antigravity";
import { ProviderNotReady } from "../../../app/src/agent/providers/base";

const SCRIPT = join(__dirname, "fake-acp-agent.mjs");
let dir: string;
let provider: AntigravityProvider;
let signedIn: boolean;
let runCommand: ReturnType<typeof vi.fn>;
const chat = { id: "c1", provider: "antigravity", providerSession: null } as Chat;

/** Messages the fake agent received, in order. */
const received = (): any[] =>
  readFileSync(join(dir, "log.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));

/** `agy login --status` follows `signedIn`; `agy mcp list` is empty. */
function fakeRun(): Promise<CommandResult> {
  return Promise.resolve({ code: 0, stdout: "" });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "acp-"));
  process.env.FAKE_LOG = join(dir, "log.jsonl");
  delete process.env.FAKE_NO_HTTP;
  signedIn = true;
  runCommand = vi.fn(async (_path: string, args: string[]): Promise<CommandResult> =>
    args[0] === "login" ? { code: signedIn ? 0 : 1, stdout: "" } : fakeRun(),
  );
  chat.providerSession = null;
  chat.model = null;
  makeProvider();
});
afterEach(async () => {
  await provider.close();
  rmSync(dir, { recursive: true, force: true });
});

/** The fake agent is started with `node fake-acp-agent.mjs` in place of `agy acp`. */
function makeProvider(): void {
  const findPath = async () => process.execPath;
  provider = new AntigravityProvider({
    deps: {
      findCli: findPath,
      client: new AcpClient({ findPath, args: [SCRIPT] }),
      runCommand,
      cliVersion: async () => "1.2.3",
      mcpUrl: "http://127.0.0.1:27823/mcp",
    },
  });
}

/** Starts the chat (once) and runs one turn, collecting events. `onEvent` can react (approve, interrupt). */
async function turn(text: string, onEvent?: (e: AgentEvent) => void): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  chat.providerSession ??= await provider.startChat(chat, "/work", "INSTR", "http://127.0.0.1:27823/mcp?chat=c1");
  await provider.send(chat, text, (e) => {
    events.push(e);
    onEvent?.(e);
  });
  return events;
}

describe("AntigravityProvider", () => {
  it("initializes with protocol 1 and the capabilities off, then creates the session with the http MCP server", async () => {
    await turn("plain");
    const msgs = received();
    expect(msgs[0].method).toBe("initialize");
    expect(msgs[0].params).toMatchObject({
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: "xrpcode" },
    });
    const sess = msgs.find((m) => m.method === "session/new")!;
    expect(sess.params).toEqual({
      cwd: "/work",
      mcpServers: [{ type: "http", name: "xrpcode", url: "http://127.0.0.1:27823/mcp?chat=c1", headers: [] }],
    });
    expect(runCommand).not.toHaveBeenCalledWith(expect.anything(), expect.arrayContaining(["mcp"]), expect.anything());
  });

  it("starts the first prompt with the instructions block, later prompts without", async () => {
    await turn("plain");
    await turn("plain");
    const prompts = received().filter((m) => m.method === "session/prompt");
    expect(prompts[0].params.prompt).toEqual([
      { type: "text", text: "INSTR" },
      { type: "text", text: "plain" },
    ]);
    expect(prompts[1].params.prompt).toEqual([{ type: "text", text: "plain" }]);
  });

  it("without http MCP support registers the server once with `agy mcp add`", async () => {
    process.env.FAKE_NO_HTTP = "1";
    await turn("plain");
    expect(received().find((m) => m.method === "session/new")!.params.mcpServers).toEqual([]);
    expect(runCommand).toHaveBeenCalledWith(process.execPath, ["mcp", "add", "xrpcode", "http://127.0.0.1:27823/mcp"], expect.anything());
    // a second chat does not register again
    await provider.startChat({ ...chat, providerSession: null }, "/work", "I", "u");
    expect(runCommand.mock.calls.filter((c) => c[1][1] === "add")).toHaveLength(1);
  });

  it("skips `agy mcp add` when the server is already listed", async () => {
    process.env.FAKE_NO_HTTP = "1";
    runCommand.mockImplementation(async (_p: string, args: string[]) => ({ code: 0, stdout: args[1] === "list" ? "xrpcode  http://x" : "" }));
    await turn("plain");
    expect(runCommand.mock.calls.some((c) => c[1][1] === "add")).toBe(false);
  });

  it("maps message chunks to deltas, the final assistant message and turn_end done", async () => {
    expect(await turn("plain")).toEqual([
      { type: "delta", text: "Hel" },
      { type: "delta", text: "lo" },
      { type: "assistant", text: "Hello" },
      { type: "turn_end", reason: "done" },
    ]);
  });

  it("maps tool calls, diffs and thoughts, and ignores plans", async () => {
    const tool = await turn("tool");
    expect(tool).toContainEqual({ type: "tool", id: "t1", name: "Read file", input: '{"path":"a.py"}', status: "running", output: undefined });
    expect(tool).toContainEqual(expect.objectContaining({ type: "tool", id: "t1", status: "done", output: "print(1)" }));
    const edit = await turn("edit");
    expect(edit).toContainEqual(expect.objectContaining({ type: "file_change", id: "e1", path: "/w/main.py", diff: expect.stringContaining("-a\n+b") }));
    expect(await turn("thought")).toEqual([
      { type: "reasoning_delta", text: "thinking" },
      { type: "reasoning", text: "thinking" },
      { type: "delta", text: "ok" },
      { type: "assistant", text: "ok" },
      { type: "turn_end", reason: "done" },
    ]);
  });

  it("emits the text before a tool call as its own message", async () => {
    const types = (await turn("text-tool")).map((e) => e.type);
    expect(types).toEqual(["delta", "assistant", "tool", "delta", "assistant", "turn_end"]);
  });

  it("lists the models of the session and switches to the chat's (#181)", async () => {
    expect(await provider.models()).toEqual([]);
    await turn("plain");
    expect(await provider.models()).toMatchObject([
      { id: "fast", label: "Fast", isDefault: true },
      { id: "pro", label: "Pro", isDefault: false },
    ]);
    const switches = () => received().filter((m) => m.method === "session/set_model").map((m) => m.params);
    expect(switches()).toEqual([]);
    chat.model = "pro";
    await turn("plain");
    await turn("plain");
    chat.model = null;
    await turn("plain");
    expect(switches()).toEqual([
      { sessionId: "sess-1", modelId: "pro" },
      { sessionId: "sess-1", modelId: "fast" },
    ]);
  });

  it("sends images as blocks before the text (#193)", async () => {
    const path = join(dir, "a.png");
    writeFileSync(path, "png");
    chat.providerSession = await provider.startChat(chat, "/work", "INSTR", "u");
    await provider.send(chat, "plain", () => undefined, [{ path, mime: "image/png" }]);
    const sent = received().find((m) => m.method === "session/prompt").params.prompt;
    expect(sent).toContainEqual({ type: "image", mimeType: "image/png", data: Buffer.from("png").toString("base64") });
    expect((await provider.status()).images).toBe(true);
  });

  it("maps refusal and JSON-RPC errors to turn_end error", async () => {
    expect((await turn("refuse")).at(-1)).toEqual({ type: "turn_end", reason: "error", error: "The agent refused" });
    expect((await turn("fail")).at(-1)).toEqual({ type: "turn_end", reason: "error", error: "boom" });
  });

  it.each([
    ["accept", "allow-1"],
    ["accept_for_chat", "allow-all"],
    ["decline", "no-1"],
  ] as const)("a command permission answered %s selects %s", async (decision, optionId) => {
    const ev = await turn("cmd", (e) => {
      if (e.type === "approval_request") void provider.resolveApproval(e.requestId, decision);
    });
    expect(ev.find((e) => e.type === "approval_request")).toMatchObject({ kind: "command", summary: "ls" });
    const answer = received().find((m) => m.id === 100)!;
    expect(answer.result).toEqual({ outcome: { outcome: "selected", optionId } });
    expect(ev).toContainEqual(expect.objectContaining({ type: "tool", id: "c1", status: "done", output: "a.py" }));
  });

  it("answers an xrpcode tool permission at once without an event", async () => {
    const ev = await turn("mcp");
    expect(ev.some((e) => e.type === "approval_request")).toBe(false);
    expect(received().find((m) => m.id === 100)!.result).toEqual({ outcome: { outcome: "selected", optionId: "allow-1" } });
  });

  it("interrupt sends session/cancel and the turn ends interrupted", async () => {
    const ev = await turn("wait", (e) => {
      if (e.type === "delta") void provider.interrupt(chat);
    });
    expect(ev.at(-1)).toEqual({ type: "turn_end", reason: "interrupted" });
    expect(received().some((m) => m.method === "session/cancel" && m.params.sessionId === "sess-1")).toBe(true);
  });

  it("interrupt answers a pending permission request cancelled", async () => {
    const ev = await turn("waitperm", (e) => {
      if (e.type === "approval_request") void provider.interrupt(chat);
    });
    expect(ev.at(-1)).toEqual({ type: "turn_end", reason: "interrupted" });
    // The fake agent logs the answer asynchronously, possibly after the turn has ended: wait for it.
    await vi.waitFor(() => expect(received().find((m) => m.permissionAnswer)).toBeDefined());
    expect(received().find((m) => m.permissionAnswer)!.permissionAnswer).toEqual({ outcome: { outcome: "cancelled" } });
  });

  it("resumes with session/load and ignores the replayed history", async () => {
    chat.providerSession = "old-session";
    const id = await provider.startChat(chat, "/work", "INSTR", "u");
    expect(id).toBe("old-session");
    expect(received().some((m) => m.method === "session/new")).toBe(false);
    chat.providerSession = id;
    const ev = await turn("plain");
    expect(ev.filter((e) => e.type === "assistant")).toEqual([{ type: "assistant", text: "Hello" }]);
  });

  it("a failed session/load starts a new session", async () => {
    chat.providerSession = "gone";
    expect(await provider.startChat(chat, "/work", "INSTR", "u")).toBe("sess-1");
  });

  it("status maps `agy login --status` and reports the version", async () => {
    expect(await provider.status()).toMatchObject({ id: "antigravity", installed: true, version: "1.2.3", signedIn: true, needsUpdate: false, account: null });
    signedIn = false;
    expect(await provider.status()).toMatchObject({ installed: true, signedIn: false, message: "Sign in to Antigravity" });
  });

  it("status without agy reports not installed", async () => {
    const p = new AntigravityProvider({ deps: { findCli: async () => null, canInstall: true, runCommand } });
    expect(await p.status()).toMatchObject({ installed: false, canInstall: true, version: null, signedIn: false });
  });

  it("send throws ProviderNotReady when not signed in", async () => {
    signedIn = false;
    chat.providerSession = "sess-1";
    await expect(provider.send(chat, "plain", () => undefined)).rejects.toBeInstanceOf(ProviderNotReady);
  });
});
