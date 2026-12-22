// Claude through the Claude Agent SDK (`query()`, one call per turn). Only an Anthropic
// API key is used; the user's own Claude.ai login is never touched (private config dir).
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { cutEventText, type AgentEvent, type AgentModel, type ApprovalDecision, type Chat, type ProviderInfo } from "@xrpcode/core";
import { dataDir } from "../../paths.js";
import { getApiKey } from "../secrets.js";
import { CLAUDE_MIN_VERSION, cliVersion, compareVersions, installClaudeCode } from "../installers.js";
import { findCli } from "../spawn-cli.js";
import { ProviderNotReady, type AgentProvider, type LocalImage } from "./base.js";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Shown when the stored SDK session is gone and a fresh one was started. */
export const LOST_MEMORY_NOTE = "Earlier messages are shown above but the agent no longer remembers them";

/** `query` and the key lookup are injectable so tests can script the message stream. */
export interface ClaudeDeps {
  /** `prompt` is a text, or one user message with content blocks (images, #193). */
  query: (args: { prompt: string | AsyncIterable<Json>; options: Options }) => AsyncIterable<Json> & { interrupt?(): Promise<void> };
  getApiKey(): Promise<string | null>;
  /**
   * The user's installed Claude Code (#173: never bundled): its path and version, or `null`.
   * The SDK runs it through `pathToClaudeCodeExecutable`.
   */
  findClaude(): Promise<{ path: string; version: string | null } | null>;
  /** Runs Anthropic's installer (or `claude update`); rejects on failure. */
  installClaude?: () => Promise<void>;
  /** The app can install Claude Code on this OS (Windows and macOS). */
  canInstall?: boolean;
  /** The models this key can use (#181). */
  listModels?: (options: Options) => Promise<Json[]>;
  /** Extra SDK options (tests), merged last. */
  extraOptions?: () => Partial<Options>;
}

/** Default lookup: `claude` on PATH or at the native installer's default location. */
async function defaultFindClaude(): Promise<{ path: string; version: string | null } | null> {
  const path = await findCli("claude");
  return path ? { path, version: await cliVersion(path) } : null;
}

const MODELS_TIMEOUT_MS = 20_000;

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
async function* lazyQuery(args: { prompt: string | AsyncIterable<Json>; options: Options }): AsyncGenerator<Json> {
  const sdk = await import("@anthropic-ai/claude-agent-sdk");
  yield* sdk.query(args as Parameters<typeof sdk.query>[0]) as AsyncIterable<Json>;
}

/** `supportedModels()` of a query that never gets a prompt, so no tokens are used. */
async function defaultListModels(options: Options): Promise<Json[]> {
  const sdk = await import("@anthropic-ai/claude-agent-sdk");
  let release: () => void = () => undefined;
  const closed = new Promise<void>((r) => (release = r));
  // eslint-disable-next-line require-yield
  const prompt = (async function* () {
    await closed;
  })();
  const query = sdk.query({ prompt, options });
  const timer = setTimeout(() => query.close(), MODELS_TIMEOUT_MS);
  try {
    return await query.supportedModels();
  } finally {
    clearTimeout(timer);
    release();
    query.close();
  }
}

/** One user message: the images, then the text (the order Anthropic recommends). */
async function* imagePrompt(text: string, images: LocalImage[]): AsyncGenerator<Json> {
  const content: Json[] = [];
  for (const i of images) {
    const data = (await readFile(i.path)).toString("base64");
    content.push({ type: "image", source: { type: "base64", media_type: i.mime, data } });
  }
  if (text) content.push({ type: "text", text });
  yield { type: "user", message: { role: "user", content }, parent_tool_use_id: null };
}

export class ClaudeProvider implements AgentProvider {
  readonly id = "claude" as const;
  readonly label = "Claude";

  private readonly envs = new Map<string, ChatEnv>();
  private readonly running = new Map<string, Running>();
  private readonly approvals = new Map<string, PendingApproval>();
  /** State of a running/failed install started from the page. */
  private installing = false;
  private installError: string | null = null;
  /** Model list of a CLI + API key: asking starts a process, so it is asked once. */
  private modelCache: { key: string; list: Promise<AgentModel[]> } | null = null;

  constructor(
    private readonly deps: ClaudeDeps = {
      query: (a) => lazyQuery(a),
      getApiKey,
      findClaude: defaultFindClaude,
      installClaude: installClaudeCode,
      listModels: defaultListModels,
      canInstall: process.platform === "win32" || process.platform === "darwin",
    },
  ) {}

  /**
   * One-click install/update of Claude Code (POST /providers/claude/install). Never rejects:
   * a failure is reported through `status().installError`.
   */
  async install(): Promise<void> {
    if (!this.deps.installClaude || this.installing) return;
    this.installing = true;
    this.installError = null;
    try {
      await this.deps.installClaude();
    } catch (err) {
      this.installError = err instanceof Error ? err.message : String(err);
    } finally {
      this.installing = false;
    }
  }

  /** The CLI to run, or `null` when it is missing or older than the SDK needs. */
  private async usableCli(): Promise<{ path: string; version: string | null; tooOld: boolean } | null> {
    const found = await this.deps.findClaude();
    if (!found) return null;
    const tooOld = found.version !== null && compareVersions(found.version, CLAUDE_MIN_VERSION) < 0;
    return { ...found, tooOld };
  }

  onStatus(): void {
    /* Claude's readiness only changes through the API-key routes; nothing to push. */
  }

  async status(): Promise<ProviderInfo> {
    const key = await this.deps.getApiKey();
    const cli = await this.usableCli();
    const ready = cli !== null && !cli.tooOld;
    return {
      id: this.id,
      label: this.label,
      installed: cli !== null,
      version: cli?.version ?? null,
      needsUpdate: cli?.tooOld ?? false,
      canInstall: this.deps.canInstall ?? false,
      installing: this.installing,
      installError: this.installError,
      loginPending: false,
      signedIn: ready && key !== null,
      account: key ? "API key" : null,
      message: !cli
        ? "Claude Code is not installed"
        : cli.tooOld
          ? `Claude Code ${cli.version} is too old; update it`
          : key
            ? null
            : "Add your Anthropic API key",
    };
  }

  /** No process yet; the session id is learned from the first turn. */
  async startChat(chat: Chat, cwd: string, instructions: string, mcpUrl: string): Promise<string> {
    this.envs.set(chat.id, { cwd, instructions, mcpUrl });
    return chat.providerSession ?? "";
  }

  async models(): Promise<AgentModel[]> {
    const cli = await this.usableCli();
    const key = await this.deps.getApiKey();
    if (!cli || cli.tooOld || !key || !this.deps.listModels) return [];
    const cacheKey = `${cli.path}|${cli.version}|${key}`;
    if (this.modelCache?.key !== cacheKey) {
      const list = this.deps
        .listModels({ pathToClaudeCodeExecutable: cli.path, settingSources: [], env: this.cliEnv(key) })
        .then((models) =>
          models.map((m) => ({ id: String(m.value), label: String(m.displayName || m.value), description: String(m.description ?? ""), isDefault: m.value === "default" })),
        );
      const entry = { key: cacheKey, list };
      this.modelCache = entry;
      // A failure is tried again next time.
      list.catch(() => {
        if (this.modelCache === entry) this.modelCache = null;
      });
    }
    return this.modelCache!.list;
  }

  /** Environment of the CLI: our key and an app-private config folder, never the user's own login. */
  private cliEnv(key: string): NodeJS.ProcessEnv {
    return { ...process.env, ANTHROPIC_API_KEY: key, CLAUDE_CONFIG_DIR: join(dataDir(), "agent", "claude-config") };
  }

  async send(chat: Chat, text: string, emit: (e: AgentEvent) => void, images: LocalImage[] = []): Promise<void> {
    const cli = await this.usableCli();
    if (!cli || cli.tooOld) throw new ProviderNotReady("Install Claude Code");
    const key = await this.deps.getApiKey();
    if (!key) throw new ProviderNotReady("Add your Anthropic API key");
    const env = this.envs.get(chat.id);
    if (!env) throw new Error("The chat was not started");

    const run: Running = { abort: new AbortController(), interrupted: false };
    this.running.set(chat.id, run);
    try {
      let resume = chat.providerSession || undefined;
      for (;;) {
        const outcome = await this.runQuery(chat, text, images, env, key, cli.path, run, resume, emit);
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
    images: LocalImage[],
    env: ChatEnv,
    key: string,
    cliPath: string,
    run: Running,
    resume: string | undefined,
    emit: (e: AgentEvent) => void,
  ): Promise<"ended" | "resume_failed"> {
    const options: Options = {
      // The user's installed Claude Code (#173): the SDK's own per-platform binary is not shipped.
      pathToClaudeCodeExecutable: cliPath,
      cwd: env.cwd,
      resume,
      abortController: run.abort,
      systemPrompt: { type: "preset", preset: "claude_code", append: env.instructions },
      mcpServers: { xrpcode: { type: "http", url: env.mcpUrl } },
      // The XRP tools are pre-allowed: the ApprovalBroker asks for the `act` ones itself.
      allowedTools: ["mcp__xrpcode"],
      permissionMode: "default",
      includePartialMessages: true,
      thinking: { type: "adaptive", display: "summarized" }, // shown in the work log (#179)
      ...(chat.model ? { model: chat.model } : {}),
      // Load the repo's CLAUDE.md and .claude/ settings (the cwd is the linked project folder);
      // the user's own global Claude settings stay out.
      settingSources: ["project"],
      canUseTool: (name, input) => this.canUseTool(chat, name, input as Json, emit),
      env: this.cliEnv(key),
      ...this.deps.extraOptions?.(),
    };

    let started = false;
    let ended = false;
    try {
      for await (const msg of this.deps.query({ prompt: images.length > 0 ? imagePrompt(text, images) : text, options })) {
        if (msg.type === "system" && msg.subtype === "init") {
          started = true;
          chat.providerSession = String(msg.session_id); // the bridge persists it after the turn
        } else if (msg.type === "stream_event") {
          const d = msg.event?.type === "content_block_delta" ? msg.event.delta : null;
          if (d?.type === "text_delta") emit({ type: "delta", text: String(d.text) });
          else if (d?.type === "thinking_delta") emit({ type: "reasoning_delta", text: String(d.thinking) });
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
      else if (b.type === "thinking" && b.thinking) emit({ type: "reasoning", text: cutEventText(String(b.thinking)) });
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
