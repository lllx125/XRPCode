import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentEvent, Chat } from "@xrpcode/core";
import { CodexProvider, CodexRpc } from "../../../app/src/agent/providers/codex";

const SCRIPT = join(__dirname, "fake-codex-server.mjs");
let dir: string;
let provider: CodexProvider;
const chat = { id: "c1", provider: "codex", providerSession: null } as Chat;

/** Messages the fake server received, in order. */
const received = (): { method?: string; params?: any; id?: number; result?: any }[] =>
  readFileSync(join(dir, "log.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "codex-"));
  process.env.FAKE_LOG = join(dir, "log.jsonl");
  const findPath = async () => process.execPath;
  const rpc = new CodexRpc({ findPath, args: [SCRIPT] });
  provider = new CodexProvider({ rpc, findCodex: findPath, openExternal: async () => undefined });
});
afterEach(async () => {
  await provider.close();
  rmSync(dir, { recursive: true, force: true });
});

/** Starts the chat and runs one turn, collecting events. `onEvent` can react (e.g. approve). */
async function turn(text: string, onEvent?: (e: AgentEvent) => void): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  chat.providerSession ??= await provider.startChat(chat, "/work", "INSTR", "http://127.0.0.1:47823/mcp?chat=c1");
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
      config: { "mcp_servers.xrpcode.url": "http://127.0.0.1:47823/mcp?chat=c1" },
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
    expect(await provider.status()).toMatchObject({ installed: true, signedIn: true, account: "a@b.c" });
  });
});
