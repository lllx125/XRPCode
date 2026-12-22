import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentEvent, Chat } from "@xrpcode/core";
import { CodexProvider, CodexRpc } from "../../../app/src/agent/providers/codex";

const SCRIPT = join(__dirname, "fake-codex-server.mjs");
let dir: string;
let provider: CodexProvider;
let codexVersion = "0.170.0";
const chat = { id: "c1", provider: "codex", providerSession: null } as Chat;

/** Messages the fake server received, in order. */
const received = (): { method?: string; params?: any; id?: number; result?: any }[] =>
  readFileSync(join(dir, "log.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "codex-"));
  process.env.FAKE_LOG = join(dir, "log.jsonl");
  const findPath = async () => process.execPath;
  const rpc = new CodexRpc({ findPath, args: [SCRIPT] });
  codexVersion = "0.170.0";
  provider = new CodexProvider({ rpc, findCodex: async () => ({ path: process.execPath, version: codexVersion }), canInstall: true });
});
afterEach(async () => {
  delete process.env.FAKE_LOGIN_COMPLETE;
  await provider.close();
  rmSync(dir, { recursive: true, force: true });
});

/** Starts the chat and runs one turn, collecting events. `onEvent` can react (e.g. approve). */
async function turn(text: string, onEvent?: (e: AgentEvent) => void): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  chat.providerSession ??= await provider.startChat(chat, "/work", "INSTR", "http://127.0.0.1:27823/mcp?chat=c1");
  await provider.send(chat, text, (e) => {
    events.push(e);
    onEvent?.(e);
  });
  return events;
}

describe("CodexProvider", () => {
  beforeEach(() => {
    chat.providerSession = null;
  });

  it("initializes first and starts the thread with cwd, instructions and the MCP url", async () => {
    await turn("plain");
    const msgs = received();
    expect(msgs[0].method).toBe("initialize");
    expect(msgs[1].method).toBe("initialized");
    const start = msgs.find((m) => m.method === "thread/start")!;
    expect(start.params).toMatchObject({
      cwd: "/work",
      developerInstructions: "INSTR",
      approvalPolicy: "on-request",
      config: { "mcp_servers.xrpcode.url": "http://127.0.0.1:27823/mcp?chat=c1" },
    });
  });

  it("maps deltas and the final message", async () => {
    const ev = await turn("plain");
    expect(ev).toEqual([
      { type: "delta", text: "Hel" },
      { type: "delta", text: "lo" },
      { type: "assistant", text: "Hello" },
      { type: "turn_end", reason: "done" },
    ]);
  });

  it("maps file changes and xrpcode tool calls", async () => {
    const ev = await turn("items");
    expect(ev).toContainEqual(expect.objectContaining({ type: "file_change", path: "/w/main.py", diff: "+x" }));
    expect(ev).toContainEqual(expect.objectContaining({ type: "tool", name: "list_robots", status: "done", output: "[]" }));
  });

  it.each([
    ["accept", "accept"],
    ["accept_for_chat", "acceptForSession"],
    ["decline", "decline"],
  ] as const)("a command approval answered %s sends %s", async (decision, expected) => {
    const ev = await turn("cmd", (e) => {
      if (e.type === "approval_request") void provider.resolveApproval(e.requestId, decision);
    });
    const req = ev.find((e) => e.type === "approval_request");
    expect(req).toMatchObject({ kind: "command", summary: "ls" });
    const answer = received().find((m) => m.id === 100)!;
    expect(answer.result).toEqual({ decision: expected });
    expect(ev).toContainEqual(expect.objectContaining({ type: "tool", name: "shell", status: "done", output: "a.py" }));
  });

  it("streams reasoning summaries (#179)", async () => {
    expect(await turn("think")).toEqual([
      { type: "reasoning_delta", text: "Look" },
      { type: "reasoning_delta", text: "\n\n" },
      { type: "reasoning_delta", text: "Then act" },
      { type: "reasoning", text: "Look\n\nThen act" },
      { type: "turn_end", reason: "done" },
    ]);
  });

  it("lists the visible models (#181) and sends the model and images (#193) of a turn", async () => {
    expect(await provider.models()).toEqual([
      { id: "gpt-a", label: "GPT A", description: "Best", isDefault: true },
      { id: "gpt-b", label: "gpt-b", description: "", isDefault: false },
    ]);
    const session = await provider.startChat(chat, "/work", "I", "u");
    await provider.send({ ...chat, providerSession: session, model: "gpt-b" }, "plain", () => undefined, [{ path: "/i/a.png", mime: "image/png" }]);
    expect(received().find((m) => m.method === "turn/start")!.params).toMatchObject({
      model: "gpt-b",
      input: [{ type: "localImage", path: "/i/a.png" }, { type: "text", text: "plain" }],
    });
  });

  it("auto-accepts the xrpcode MCP elicitation", async () => {
    const ev = await turn("elicit");
    expect(ev.at(-1)).toEqual({ type: "turn_end", reason: "done" });
    expect(received().find((m) => m.id === 100)!.result).toMatchObject({ action: "accept" });
  });

  it("turns an error notification into turn_end with the message", async () => {
    const ev = await turn("fail");
    expect(ev.at(-1)).toEqual({ type: "turn_end", reason: "error", error: "boom" });
  });

  it("interrupt sends turn/interrupt and ends the turn as interrupted", async () => {
    chat.providerSession = await provider.startChat(chat, "/work", "I", "u");
    const events: AgentEvent[] = [];
    const done = provider.send(chat, "slow", (e) => events.push(e));
    await vi.waitFor(async () => {
      await provider.interrupt(chat);
      expect(received().some((m) => m.method === "turn/interrupt")).toBe(true);
    });
    await done;
    expect(events.at(-1)).toEqual({ type: "turn_end", reason: "interrupted" });
  });

  it("starts a new thread when the stored one cannot be resumed", async () => {
    const withGone = { ...chat, providerSession: "gone" } as Chat;
    expect(await provider.startChat(withGone, "/w", "I", "u")).toBe("thread-1");
    expect(received().map((m) => m.method)).toContain("thread/resume");
    expect(received().map((m) => m.method)).toContain("thread/start");
  });

  it("reports sign-in status from account/read", async () => {
    expect(await provider.status()).toMatchObject({
      id: "codex", installed: true, version: "0.170.0", needsUpdate: false, canInstall: true,
      installing: false, installError: null, loginPending: false, signedIn: true, account: "a@b.c",
    });
  });

  it("reports needsUpdate for a Codex older than the minimum, without starting it", async () => {
    codexVersion = "0.100.0";
    const s = await provider.status();
    expect(s).toMatchObject({ installed: true, needsUpdate: true, signedIn: false, version: "0.100.0" });
    expect(s.message).toContain("too old");
    expect(existsSync(join(dir, "log.jsonl"))).toBe(false); // the app-server was never spawned
  });

  it("login starts a device-code sign-in and returns the code without opening a browser", async () => {
    expect(await provider.login()).toEqual({ verificationUrl: "https://example.test/device", userCode: "ABCD-1234" });
    expect(received().find((m) => m.method === "account/login/start")?.params).toEqual({ type: "chatgptDeviceCode" });
    expect((await provider.status()).loginPending).toBe(true);
    // The fake server answers a login/cancel and then reports completion.
    await provider.cancelLogin();
    expect(received().find((m) => m.method === "account/login/cancel")?.params).toEqual({ loginId: "login-1" });
    expect((await provider.status()).loginPending).toBe(false);
  });

  it("account/login/completed clears loginPending and emits a status event", async () => {
    process.env.FAKE_LOGIN_COMPLETE = "1";
    const events: AgentEvent[] = [];
    provider.onStatus((e) => events.push(e));
    await provider.login();
    await vi.waitFor(() => expect(events).toContainEqual(expect.objectContaining({ type: "status", provider: "codex", ready: true })));
    expect((await provider.status()).loginPending).toBe(false);
  });

  it("an API-key sign-in sends type apiKey", async () => {
    expect(await provider.login({ apiKey: "sk-x" })).toEqual({});
    expect(received().find((m) => m.method === "account/login/start")?.params).toEqual({ type: "apiKey", apiKey: "sk-x" });
  });

  it("install runs the installer once, restarts the app-server and keeps a failure", async () => {
    let fail = true;
    const install = vi.fn(async () => {
      if (fail) throw new Error("no network");
      return "/bin/codex";
    });
    const rpc = new CodexRpc({ findPath: async () => process.execPath, args: [SCRIPT] });
    const p = new CodexProvider({ rpc, findCodex: async () => null, install, canInstall: true });
    const restart = vi.spyOn(rpc, "restart");
    expect(await p.status()).toMatchObject({ installed: false, canInstall: true });
    const job = p.install();
    expect(p.install()).toBe(job); // a second click shares the job
    await job;
    expect(install).toHaveBeenCalledTimes(1);
    expect(restart).toHaveBeenCalled();
    expect((await p.status()).installError).toBe("no network");
    fail = false;
    await p.install();
    expect((await p.status()).installError).toBeNull();
    await p.close();
  });
});
