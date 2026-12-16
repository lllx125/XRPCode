// Claude through the Claude Agent SDK (`query()`, one call per turn). Only an Anthropic
// API key is used; the user's own Claude.ai login is never touched (private config dir).
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { cutEventText, type AgentEvent, type ApprovalDecision, type Chat } from "@xrpcode/core";
import { dataDir } from "../../paths.js";
import { getApiKey } from "../secrets.js";
import { ProviderNotReady, type AgentProvider, type ProviderStatus } from "./base.js";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Shown when the stored SDK session is gone and a fresh one was started. */
export const LOST_MEMORY_NOTE = "Earlier messages are shown above but the agent no longer remembers them";

/** `query` and the key lookup are injectable so tests can script the message stream. */
export interface ClaudeDeps {
  query: (args: { prompt: string; options: Options }) => AsyncIterable<Json> & { interrupt?(): Promise<void> };
  getApiKey(): Promise<string | null>;
  /** Extra SDK options (e.g. the Electron-as-Node runtime), merged last. */
  extraOptions?: () => Partial<Options>;
}

interface Running {
  abort: AbortController;
  interrupted: boolean;
}

interface PendingApproval {
  settle(decision: ApprovalDecision): void;
}

/** What the turn needs to know about the chat's environment (set by `startChat`). */
interface ChatEnv {
  cwd: string;
  instructions: string;
  mcpUrl: string;
}

/**
 * The SDK's `query()`, loaded on first use with a dynamic `import()` (#166): the SDK is ESM-only
 * and external to the CommonJS app bundle, so a static import would become `require()`, which
 * Electron's Node refuses for ES modules, and the app would not start at all.
 */
async function* lazyQuery(args: { prompt: string; options: Options }): AsyncGenerator<Json> {
  const sdk = await import("@anthropic-ai/claude-agent-sdk");
  yield* sdk.query(args) as AsyncIterable<Json>;
}

export class ClaudeProvider implements AgentProvider {
  readonly id = "claude" as const;
  readonly label = "Claude";

  private readonly envs = new Map<string, ChatEnv>();
  private readonly running = new Map<string, Running>();
  private readonly approvals = new Map<string, PendingApproval>();

  constructor(
    private readonly deps: ClaudeDeps = {
      query: (a) => lazyQuery(a),
      getApiKey,
      extraOptions: electronAsNode,
    },
  ) {}

  onStatus(): void {
    /* Claude's readiness only changes through the API-key routes; nothing to push. */
  }

  async status(): Promise<ProviderStatus> {
    const key = await this.deps.getApiKey();
    return {
      installed: true, // the SDK bundles the CLI
      signedIn: key !== null,
      account: key ? "API key" : null,
      message: key ? null : "Add your Anthropic API key",
    };
  }

  /** No process yet; the session id is learned from the first turn. */
  async startChat(chat: Chat, cwd: string, instructions: string, mcpUrl: string): Promise<string> {
    this.envs.set(chat.id, { cwd, instructions, mcpUrl });
    return chat.providerSession ?? "";
  }

  async send(chat: Chat, text: string, emit: (e: AgentEvent) => void): Promise<void> {
    const key = await this.deps.getApiKey();
    if (!key) throw new ProviderNotReady("Add your Anthropic API key");
    const env = this.envs.get(chat.id);
    if (!env) throw new Error("The chat was not started");

    const run: Running = { abort: new AbortController(), interrupted: false };
    this.running.set(chat.id, run);
    try {
      let resume = chat.providerSession || undefined;
      for (;;) {
        const outcome = await this.runQuery(chat, text, env, key, run, resume, emit);
        if (outcome === "resume_failed") {
          // The session files are gone: continue in a fresh session and say so.
          chat.providerSession = null;
          resume = undefined;
          emit({ type: "assistant", text: LOST_MEMORY_NOTE });
          continue;
        }
        return;
      }
    } finally {
      this.running.delete(chat.id);
    }
  }

  /** One `query()`. Returns `resume_failed` when resuming failed before the session started. */
  private async runQuery(
    chat: Chat,
    text: string,
    env: ChatEnv,
    key: string,
    run: Running,
    resume: string | undefined,
    emit: (e: AgentEvent) => void,
  ): Promise<"ended" | "resume_failed"> {
    const options: Options = {
      cwd: env.cwd,
      resume,
      abortController: run.abort,
      systemPrompt: { type: "preset", preset: "claude_code", append: env.instructions },
      mcpServers: { xrpcode: { type: "http", url: env.mcpUrl } },
      // The XRP tools are pre-allowed: the ApprovalBroker asks for the `act` ones itself.
      allowedTools: ["mcp__xrpcode"],
      permissionMode: "default",
      includePartialMessages: true,
      // Load the repo's CLAUDE.md and .claude/ settings (the cwd is the linked project folder);
      // the user's own global Claude settings stay out.
      settingSources: ["project"],
      canUseTool: (name, input) => this.canUseTool(chat, name, input as Json, emit),
      env: {
        ...process.env,
        ANTHROPIC_API_KEY: key,
        // App-private config folder: the bundled CLI never sees the user's Claude.ai login.
        CLAUDE_CONFIG_DIR: join(dataDir(), "agent", "claude-config"),
      },
      ...this.deps.extraOptions?.(),
    };

    let started = false;
    let ended = false;
    try {
      for await (const msg of this.deps.query({ prompt: text, options })) {
        if (msg.type === "system" && msg.subtype === "init") {
          started = true;
          chat.providerSession = String(msg.session_id); // the bridge persists it after the turn
        } else if (msg.type === "stream_event") {
          const d = msg.event?.type === "content_block_delta" ? msg.event.delta : null;
          if (d?.type === "text_delta") emit({ type: "delta", text: String(d.text) });
        } else if (msg.type === "assistant") {
          started = true;
          this.onAssistant(msg, emit);
        } else if (msg.type === "user") {
          this.onToolResults(msg, emit);
        } else if (msg.type === "result") {
          started = true;
          ended = true;
          if (run.interrupted) emit({ type: "turn_end", reason: "interrupted" });
          else if (msg.is_error) emit({ type: "turn_end", reason: "error", error: String(msg.result ?? msg.subtype ?? "The turn failed") });
          else emit({ type: "turn_end", reason: "done" });
        }
      }
    } catch (e) {
      if (resume && !started && !run.interrupted) return "resume_failed";
      if (!ended) {
        if (run.interrupted) emit({ type: "turn_end", reason: "interrupted" });
        else emit({ type: "turn_end", reason: "error", error: (e as Error).message });
        ended = true;
      }
    }
    if (!ended) emit({ type: "turn_end", reason: run.interrupted ? "interrupted" : "done" });
    return "ended";
  }

  private onAssistant(msg: Json, emit: (e: AgentEvent) => void): void {
    const blocks: Json[] = Array.isArray(msg.message?.content) ? msg.message.content : [];
    for (const b of blocks) {
      if (b.type === "text" && b.text) emit({ type: "assistant", text: String(b.text) });
      else if (b.type === "tool_use") {
        emit({ type: "tool", id: b.id, name: String(b.name).replace(/^mcp__xrpcode__/, ""), input: b.input, status: "running" });
      }
    }
  }

  /** `tool_result` blocks of the following user message complete the running tool cards. */
  private onToolResults(msg: Json, emit: (e: AgentEvent) => void): void {
    const blocks: Json[] = Array.isArray(msg.message?.content) ? msg.message.content : [];
    for (const b of blocks) {
      if (b.type !== "tool_result") continue;
      const out = Array.isArray(b.content) ? b.content.map((c: Json) => (c.type === "text" ? c.text : "")).join("\n") : String(b.content ?? "");
      emit({ type: "tool", id: b.tool_use_id, name: "", input: null, status: b.is_error ? "error" : "done", output: cutEventText(out) });
    }
  }

  /** Permission check for Claude's own tools (Bash, Write, Edit, ...). */
  private async canUseTool(chat: Chat, name: string, input: Json, emit: (e: AgentEvent) => void) {
    if (chat.allowedTools.includes(name)) return { behavior: "allow" as const, updatedInput: input };
    const requestId = randomUUID();
    const isCommand = name === "Bash";
    const summary = isCommand ? String(input.command ?? "Run a command") : `${name}: ${String(input.file_path ?? input.path ?? "")}`.trim();
    const detail = isCommand ? "" : cutEventText(String(input.content ?? input.new_string ?? ""));
    const decision = await new Promise<ApprovalDecision>((resolve) => {
      this.approvals.set(requestId, {
        settle: (d) => {
          this.approvals.delete(requestId);
          resolve(d);
        },
      });
      emit({ type: "approval_request", requestId, kind: isCommand ? "command" : "file", summary, detail });
    });
    if (decision === "decline") return { behavior: "deny" as const, message: "The user declined." };
    if (decision === "accept_for_chat") chat.allowedTools.push(name);
    return { behavior: "allow" as const, updatedInput: input };
  }

  async interrupt(chat: Chat): Promise<void> {
    const run = this.running.get(chat.id);
    if (!run) return;
    run.interrupted = true;
    run.abort.abort();
  }

  async resolveApproval(requestId: string, decision: ApprovalDecision): Promise<void> {
    this.approvals.get(requestId)?.settle(decision);
  }

  async close(): Promise<void> {
    for (const a of this.approvals.values()) a.settle("decline");
    for (const r of this.running.values()) r.abort.abort();
  }
}

/** In the packaged app there may be no system Node: run the bundled CLI with Electron in Node mode. */
function electronAsNode(): Partial<Options> {
  if (!process.versions.electron) return {};
  return {
    spawnClaudeCodeProcess: (o) =>
      spawn(process.execPath, o.args, {
        cwd: o.cwd,
        env: { ...o.env, ELECTRON_RUN_AS_NODE: "1" },
        signal: o.signal,
        stdio: ["pipe", "pipe", "ignore"],
      }) as never,
  };
}
