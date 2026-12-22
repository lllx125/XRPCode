import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentEvent, Chat } from "@xrpcode/core";
import { ClaudeProvider, LOST_MEMORY_NOTE, type ClaudeDeps } from "../../../app/src/agent/providers/claude";
import { ProviderNotReady } from "../../../app/src/agent/providers/base";
import { setPathsForTests } from "../../../app/src/paths";

type Msg = Record<string, unknown>;

/** A `query` stand-in that records its arguments and yields `script` (or throws). */
function fakeQuery(script: Msg[] | (() => AsyncGenerator<Msg>)) {
  const calls: { prompt: string; options: any }[] = [];
  const query: ClaudeDeps["query"] = (args) => {
    calls.push(args);
    if (typeof script === "function") return script() as never;
    return (async function* () {
      for (const m of script) yield m;
    })() as never;
  };
  return { calls, query };
}

const init = { type: "system", subtype: "init", session_id: "sess-1" };
const done = { type: "result", subtype: "success", is_error: false, result: "ok" };

/** The installed Claude Code the provider finds (#173: never bundled). */
type Cli = { path: string; version: string | null } | null;

function setup(
  script: Msg[] | (() => AsyncGenerator<Msg>),
  key: string | null = "sk-ant-key",
  cli: Cli = { path: "/home/u/.local/bin/claude", version: "2.1.335" },
  installClaude?: () => Promise<void>,
) {
  const q = fakeQuery(script);
  const provider = new ClaudeProvider({
    query: q.query,
    getApiKey: async () => key,
    findClaude: async () => cli,
    installClaude,
    canInstall: true,
  });
  const chat = { id: "c1", providerSession: null, allowedTools: [] as string[] } as unknown as Chat;
  return { ...q, provider, chat };
}

async function run(s: ReturnType<typeof setup>, text = "hi", onEvent?: (e: AgentEvent) => void): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  await s.provider.startChat(s.chat, "/work", "INSTR", "http://127.0.0.1:27823/mcp?chat=c1");
  await s.provider.send(s.chat, text, (e) => {
    events.push(e);
    onEvent?.(e);
  });
  return events;
}

beforeEach(() => setPathsForTests("/tmp/xrpcode-claude-test"));

describe("ClaudeProvider", () => {
  it("passes the key, private config dir, MCP url and allowed tools; resumes on the next turn", async () => {
    const s = setup([init, done]);
    await run(s);
    const o = s.calls[0].options;
    expect(o.pathToClaudeCodeExecutable).toBe("/home/u/.local/bin/claude");
    expect(o.env.ANTHROPIC_API_KEY).toBe("sk-ant-key");
    expect(o.env.CLAUDE_CONFIG_DIR).toContain("claude-config");
    expect(o.mcpServers.xrpcode).toEqual({ type: "http", url: "http://127.0.0.1:27823/mcp?chat=c1" });
    expect(o.settingSources).toEqual([]);
    expect(o.allowedTools).toEqual(["mcp__xrpcode"]);
    expect(o.systemPrompt).toMatchObject({ preset: "claude_code", append: "INSTR" });
    expect(o.resume).toBeUndefined();
    expect(s.chat.providerSession).toBe("sess-1");

    await s.provider.send(s.chat, "again", () => undefined);
    expect(s.calls[1].options.resume).toBe("sess-1");
  });

  it("refuses without an API key", async () => {
    const s = setup([init, done], null);
    await s.provider.startChat(s.chat, "/w", "I", "u");
    await expect(s.provider.send(s.chat, "x", () => undefined)).rejects.toBeInstanceOf(ProviderNotReady);
    expect(await s.provider.status()).toMatchObject({ signedIn: false });
  });

  it("maps SDK messages to events", async () => {
    const s = setup([
      init,
      { type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Hi" } } },
      { type: "assistant", message: { content: [{ type: "text", text: "Hi there" }, { type: "tool_use", id: "t1", name: "mcp__xrpcode__list_robots", input: {} }] } },
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "[]" }], is_error: false }] } },
      done,
    ]);
    const ev = await run(s);
    expect(ev).toEqual([
      { type: "delta", text: "Hi" },
      { type: "assistant", text: "Hi there" },
      { type: "tool", id: "t1", name: "list_robots", input: {}, status: "running" },
      { type: "tool", id: "t1", name: "", input: null, status: "done", output: "[]" },
      { type: "turn_end", reason: "done" },
    ]);
  });

  it("maps thinking to reasoning events (#179)", async () => {
    const s = setup([
      init,
      { type: "stream_event", event: { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "Hm" } } },
      { type: "assistant", message: { content: [{ type: "thinking", thinking: "Hmm" }] } },
      done,
    ]);
    expect(await run(s)).toEqual([
      { type: "reasoning_delta", text: "Hm" },
      { type: "reasoning", text: "Hmm" },
      { type: "turn_end", reason: "done" },
    ]);
  });

  it("passes the chat's model (#181) and sends images as one message with content blocks (#193)", async () => {
    const s = setup([init, done]);
    s.chat.model = "opus";
    await s.provider.startChat(s.chat, "/w", "I", "u");
    const dir = mkdtempSync(join(tmpdir(), "claude-img-"));
    writeFileSync(join(dir, "a.png"), "png");
    await s.provider.send(s.chat, "what is this?", () => undefined, [{ path: join(dir, "a.png"), mime: "image/png" }]);
    expect(s.calls[0].options.model).toBe("opus");
    const messages: Msg[] = [];
    for await (const m of s.calls[0].prompt as unknown as AsyncIterable<Msg>) messages.push(m);
    expect(messages).toMatchObject([
      {
        type: "user",
        message: {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: "image/png", data: Buffer.from("png").toString("base64") } },
            { type: "text", text: "what is this?" },
          ],
        },
      },
    ]);
    rmSync(dir, { recursive: true, force: true });
  });

  it("asks the CLI for its models once, again after a failure (#181)", async () => {
    const listModels = vi.fn().mockRejectedValueOnce(new Error("offline"));
    listModels.mockResolvedValue([{ value: "default", displayName: "Default", description: "Best" }, { value: "haiku", displayName: "Haiku" }]);
    const provider = new ClaudeProvider({
      query: fakeQuery([]).query,
      getApiKey: async () => "k",
      findClaude: async () => ({ path: "/claude", version: "2.1.335" }),
      canInstall: true,
      listModels,
    });
    await expect(provider.models()).rejects.toThrow("offline");
    await provider.models();
    expect(await provider.models()).toMatchObject([{ id: "default", label: "Default", isDefault: true }, { id: "haiku", label: "Haiku", isDefault: false }]);
    expect(listModels).toHaveBeenCalledTimes(2);
  });

  it("reports an error result", async () => {
    const s = setup([init, { type: "result", subtype: "error_during_execution", is_error: true, result: "bad" }]);
    expect((await run(s)).at(-1)).toEqual({ type: "turn_end", reason: "error", error: "bad" });
  });

  it("canUseTool waits for the user, remembers accept_for_chat and denies on decline", async () => {
    const emitted: AgentEvent[] = [];
    const requests = () => emitted.filter((e) => e.type === "approval_request") as Extract<AgentEvent, { type: "approval_request" }>[];
    // The scripted turn calls the permission callback the way the SDK would.
    const s = setup(async function* () {
      yield init;
      const canUse = s.calls[0].options.canUseTool as (n: string, i: unknown) => Promise<{ behavior: string }>;

      const first = canUse("Bash", { command: "ls" });
      await vi.waitFor(() => expect(requests()).toHaveLength(1));
      expect(requests()[0]).toMatchObject({ kind: "command", summary: "ls" });
      await s.provider.resolveApproval(requests()[0].requestId, "accept_for_chat");
      expect((await first).behavior).toBe("allow");

      // Bash is now allowed for the chat: no new request.
      expect((await canUse("Bash", { command: "pwd" })).behavior).toBe("allow");
      expect(requests()).toHaveLength(1);

      const edit = canUse("Edit", { file_path: "/a" });
      await vi.waitFor(() => expect(requests()).toHaveLength(2));
      expect(requests()[1].kind).toBe("file");
      await s.provider.resolveApproval(requests()[1].requestId, "decline");
      expect(await edit).toMatchObject({ behavior: "deny" });
      yield done;
    });
    await s.provider.startChat(s.chat, "/w", "I", "u");
    await s.provider.send(s.chat, "x", (e) => emitted.push(e));
    expect(s.chat.allowedTools).toEqual(["Bash"]);
  });

  it("interrupt aborts the controller and ends the turn as interrupted", async () => {
    const s = setup(async function* () {
      yield init;
      await new Promise((_, rej) => s.calls[0].options.abortController.signal.addEventListener("abort", () => rej(new Error("aborted"))));
    });
    const events: AgentEvent[] = [];
    await s.provider.startChat(s.chat, "/w", "I", "u");
    const p = s.provider.send(s.chat, "x", (e) => events.push(e));
    await vi.waitFor(() => expect(s.calls).toHaveLength(1));
    await s.provider.interrupt(s.chat);
    await p;
    expect(events.at(-1)).toEqual({ type: "turn_end", reason: "interrupted" });
  });

  it("starts a fresh session with a note when resume fails", async () => {
    let n = 0;
    const s = setup(async function* () {
      if (n++ === 0) throw new Error("No conversation found");
      yield init;
      yield done;
    });
    s.chat.providerSession = "old";
    const ev = await run(s);
    expect(s.calls[0].options.resume).toBe("old");
    expect(s.calls[1].options.resume).toBeUndefined();
    expect(ev[0]).toEqual({ type: "assistant", text: LOST_MEMORY_NOTE });
    expect(s.chat.providerSession).toBe("sess-1");
  });

  // #173: Claude Code is the user's own install, found, installed or updated on one click.
  it("reports a missing Claude Code as installable and refuses to send", async () => {
    const s = setup([init, done], "sk-ant-key", null);
    expect(await s.provider.status()).toMatchObject({
      installed: false,
      canInstall: true,
      signedIn: false,
      message: "Claude Code is not installed",
    });
    await s.provider.startChat(s.chat, "/work", "INSTR", "http://x/mcp");
    await expect(s.provider.send(s.chat, "hi", () => undefined)).rejects.toThrow("Install Claude Code");
    expect(s.calls).toHaveLength(0);
  });

  it("reports an old Claude Code as needing an update", async () => {
    const s = setup([init, done], "sk-ant-key", { path: "/c", version: "1.0.0" });
    expect(await s.provider.status()).toMatchObject({ installed: true, version: "1.0.0", needsUpdate: true, signedIn: false });
  });

  it("install() records a failure instead of rejecting", async () => {
    const s = setup([init, done], null, null, async () => {
      throw new Error("installer failed");
    });
    await s.provider.install();
    expect(await s.provider.status()).toMatchObject({ installing: false, installError: "installer failed" });
  });
});
