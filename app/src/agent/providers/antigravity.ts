// Antigravity through its CLI `agy acp`: the Agent Client Protocol (ACP, protocol version 1),
// JSON-RPC 2.0 over stdio, one JSON object per line (the same framing as `CodexRpc`).
// Spec: specs/agent.md -> "app/src/agent/providers/antigravity.ts (#171)".
import { execFile, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import {
  cutEventText,
  type AgentEvent,
  type AgentModel,
  type ApprovalDecision,
  type Chat,
  type ProviderInfo,
} from "@xrpcode/core";
import { cliVersion } from "../installers.js";
import { findCli, spawnCli } from "../spawn-cli.js";
import { ProviderNotReady, type AgentProvider, type LocalImage } from "./base.js";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Raised for a JSON-RPC error response (or an unsupported agent->client request). */
export class AcpError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// JSON-RPC client
// ---------------------------------------------------------------------------

export interface AcpClientOptions {
  /** Resolves the `agy` executable (`null` when Antigravity is not installed). */
  findPath(): Promise<string | null>;
  /** Arguments after the executable; default `["acp"]`. */
  args?: string[];
  /** Our version, sent in `clientInfo`. */
  version?: string;
  spawn?: typeof spawnCli;
}

/** What the agent said it can do in the `initialize` result (the parts we use). */
export interface AgentCapabilities {
  loadSession: boolean;
  mcpHttp: boolean;
  /** Prompts may contain image blocks (#193). */
  image: boolean;
}

/** JSON-RPC client of one `agy acp` process; restarts on demand after it died. */
export class AcpClient {
  private proc: ChildProcess | null = null;
  private starting: Promise<void> | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, { resolve(v: any): void; reject(e: Error): void; timer: NodeJS.Timeout | null }>(); // eslint-disable-line @typescript-eslint/no-explicit-any
  private notificationCbs: ((method: string, params: Json) => void)[] = [];
  private serverRequestCb: ((method: string, params: Json) => Promise<unknown>) | null = null;
  /** Capabilities from the latest `initialize`. */
  capabilities: AgentCapabilities = { loadSession: false, mcpHttp: false, image: false };

  constructor(private readonly opts: AcpClientOptions) {}

  /** The agent process has started (its `capabilities` are real). */
  get running(): boolean {
    return this.proc !== null;
  }

  onNotification(cb: (method: string, params: Json) => void): void {
    this.notificationCbs.push(cb);
  }

  /** `cb` returns the result sent back for an agent->client request; throwing sends a JSON-RPC error. */
  onServerRequest(cb: (method: string, params: Json) => Promise<unknown>): void {
    this.serverRequestCb = cb;
  }

  /** Spawns the process and performs the `initialize` handshake (once; later calls reuse it). */
  start(): Promise<void> {
    if (this.proc && this.proc.exitCode === null && this.starting) return this.starting;
    this.starting = this.spawnAndInit().catch((e) => {
      this.kill();
      throw e;
    });
    return this.starting;
  }

  private async spawnAndInit(): Promise<void> {
    const path = await this.opts.findPath();
    if (!path) throw new ProviderNotReady("Antigravity is not installed");
    const proc = (this.opts.spawn ?? spawnCli)(path, this.opts.args ?? ["acp"], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    this.proc = proc;
    createInterface({ input: proc.stdout! }).on("line", (line) => this.onLine(line));
    proc.on("error", () => this.onExit(proc));
    proc.on("exit", () => this.onExit(proc));
    const r = await this.rawRequest<any>("initialize", { // eslint-disable-line @typescript-eslint/no-explicit-any
      protocolVersion: 1,
      // We offer the agent neither our file system nor a terminal: it uses its own.
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: "xrpcode", title: "XRPCode", version: this.opts.version ?? "0.1.0" },
    });
    const caps = r?.agentCapabilities ?? {};
    this.capabilities = { loadSession: caps.loadSession === true, mcpHttp: caps.mcpCapabilities?.http === true, image: caps.promptCapabilities?.image === true };
  }

  /** Sends a request after making sure the process runs. `timeoutMs` 0 = wait forever. */
  async request<T = any>(method: string, params: unknown, timeoutMs = 60_000): Promise<T> { // eslint-disable-line @typescript-eslint/no-explicit-any
    await this.start();
    return this.rawRequest(method, params, timeoutMs);
  }

  /** Sends a notification (no answer expected). */
  async notify(method: string, params: unknown): Promise<void> {
    await this.start();
    this.write({ method, params });
  }

  private rawRequest<T>(method: string, params: unknown, timeoutMs = 60_000): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              this.pending.delete(id);
              reject(new Error(`Antigravity did not answer ${method} in time`));
            }, timeoutMs)
          : null;
      this.pending.set(id, { resolve, reject, timer });
      this.write({ id, method, params });
    });
  }

  private write(msg: Json): void {
    this.proc?.stdin?.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  }

  private onLine(line: string): void {
    let msg: Json;
    try {
      msg = JSON.parse(line);
    } catch {
      return; // not protocol output
    }
    if (msg.method !== undefined && msg.id !== undefined) {
      void this.answerServerRequest(msg.id, msg.method, msg.params ?? {});
    } else if (msg.method !== undefined) {
      for (const cb of this.notificationCbs) cb(msg.method, msg.params ?? {});
    } else if (msg.id !== undefined) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (p.timer) clearTimeout(p.timer);
      if (msg.error) p.reject(new AcpError(msg.error.code ?? -1, msg.error.message ?? "Antigravity error"));
      else p.resolve(msg.result);
    }
  }

  private async answerServerRequest(id: unknown, method: string, params: Json): Promise<void> {
    try {
      if (!this.serverRequestCb) throw new AcpError(-32601, "not supported");
      this.write({ id, result: await this.serverRequestCb(method, params) });
    } catch (e) {
      this.write({ id, error: { code: e instanceof AcpError ? e.code : -32601, message: (e as Error).message || "not supported" } });
    }
  }

  /** The process ended: fail everything waiting for it (the next request restarts it). */
  private onExit(proc: ChildProcess): void {
    if (this.proc !== proc) return;
    this.proc = null;
    this.starting = null;
    for (const [id, p] of this.pending) {
      if (p.timer) clearTimeout(p.timer);
      p.reject(new Error("Antigravity stopped unexpectedly"));
      this.pending.delete(id);
    }
  }

  private kill(): void {
    const p = this.proc;
    this.proc = null;
    this.starting = null;
    p?.kill();
  }

  close(): void {
    this.kill();
  }
}

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

/** Result of a short helper command (`agy login --status`, `agy mcp list`, ...). */
export interface CommandResult {
  /** Exit code; `null` when the command could not run or timed out. */
  code: number | null;
  stdout: string;
}

/** Everything the provider reads from the machine; tests replace it. */
export interface AntigravityDeps {
  /** Path of the `agy` executable, or `null`. */
  findCli(): Promise<string | null>;
  /** Spawns a long-running process (`agy acp`, `agy login`). */
  spawn: typeof spawnCli;
  /** Runs a short command to its end (never throws). */
  runCommand(path: string, args: string[], timeoutMs: number): Promise<CommandResult>;
  /** `<path> --version` -> "1.2.3" or `null`. */
  cliVersion(path: string): Promise<string | null>;
  /** URL registered with `agy mcp add` when the agent lacks ACP http MCP support. */
  mcpUrl: string;
  /** The app can install `agy` here (Windows and macOS). */
  canInstall: boolean;
  /** State of the installer job (`installers.ts`). */
  installJob(): { installing: boolean; installError: string | null };
  /** Replace the JSON-RPC client (tests); default: `AcpClient` on `agy acp`. */
  client?: AcpClient;
  version?: string;
}

/** Real `execFile`-based `runCommand`. */
function execCommand(path: string, args: string[], timeoutMs: number): Promise<CommandResult> {
  return new Promise((resolve) => {
    // `.cmd` shims would need a shell; `agy` is a real executable on every supported platform.
    execFile(path, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout) => {
      const code = err ? (typeof (err as NodeJS.ErrnoException & { code?: unknown }).code === "number" ? ((err as any).code as number) : null) : 0; // eslint-disable-line @typescript-eslint/no-explicit-any
      resolve({ code, stdout: String(stdout ?? "") });
    });
  });
}

/** The XRP tools (`tools.ts`): a permission request titled with one of these belongs to our MCP server. */
const XRP_TOOL_NAMES = new Set([
  "list_robots", "robot_status", "robot_wiring", "list_robot_files", "read_robot_file", "workspace_status",
  "read_console", "upload_files", "pull_files", "run_program", "run_scratch", "stop_program", "exec_python",
  "commit_and_push", "current_page", "open_page", "page_screenshot",
  "connect", "disconnect", "switch_transport", "configure_wifi", "robot_settings",
  "twin_update",
  "docs_index", "docs_search", "docs_read",
]);

/** What we know about one tool call of a turn (updates carry only the changed fields). */
interface ToolCallInfo {
  title: string;
  kind: string;
  rawInput: unknown;
  status: string;
}

/** State of the turn currently running in one session. */
interface TurnState {
  emit(e: AgentEvent): void;
  /** Answer text streamed since the last step (becomes an `assistant` event). */
  text: string;
  /** Thinking streamed since the last step (becomes a `reasoning` event). */
  thought: string;
  calls: Map<string, ToolCallInfo>;
}

interface PendingApproval {
  sessionId: string;
  /** `null` = the turn was cancelled. */
  settle(decision: ApprovalDecision | null): void;
}

const LOGIN_TIMEOUT_MS = 5 * 60_000;

export class AntigravityProvider implements AgentProvider {
  readonly id = "antigravity" as const;
  readonly label = "Antigravity";

  private readonly deps: AntigravityDeps;
  private readonly client: AcpClient;
  private readonly turns = new Map<string, TurnState>();
  private readonly approvals = new Map<string, PendingApproval>();
  /** Instructions of new sessions, sent with the first prompt (ACP has no system-prompt field). */
  private readonly firstPromptInstructions = new Map<string, string>();
  private readonly statusCbs: ((e: AgentEvent) => void)[] = [];
  private login_: ChildProcess | null = null;
  private mcpRegistered = false;
  /** Models offered by the last session opened; empty until then (#181). */
  private modelList: AgentModel[] = [];
  /** The model each open session uses, as far as we know. */
  private readonly sessionModel = new Map<string, string>();

  /**
   * `settings.agyPath` is the user's override of the `agy` location; `deps` replaces
   * machine access (tests). Missing deps use the real CLI helpers.
   */
  constructor(opts: { settings?: { agyPath?: string | null }; deps?: Partial<AntigravityDeps> } = {}) {
    const find = opts.deps?.findCli ?? (() => findCli("agy", opts.settings?.agyPath ?? null));
    const spawn = opts.deps?.spawn ?? spawnCli;
    this.deps = {
      findCli: find,
      spawn,
      runCommand: opts.deps?.runCommand ?? execCommand,
      cliVersion: opts.deps?.cliVersion ?? cliVersion,
      mcpUrl: opts.deps?.mcpUrl ?? "http://127.0.0.1:27823/mcp",
      canInstall: opts.deps?.canInstall ?? (process.platform === "win32" || process.platform === "darwin"),
      installJob: opts.deps?.installJob ?? (() => ({ installing: false, installError: null })),
      version: opts.deps?.version,
    };
    this.client = opts.deps?.client ?? new AcpClient({ findPath: find, spawn, version: opts.deps?.version });
    this.client.onNotification((method, params) => this.onNotification(method, params));
    this.client.onServerRequest((method, params) => this.onServerRequest(method, params));
  }

  onStatus(cb: (e: AgentEvent) => void): void {
    this.statusCbs.push(cb);
  }

  // -- status / sign-in ------------------------------------------------------

  async status(): Promise<ProviderInfo> {
    const job = this.deps.installJob();
    const base = {
      id: this.id,
      label: this.label,
      canInstall: this.deps.canInstall,
      installing: job.installing,
      installError: job.installError,
      loginPending: this.login_ !== null,
      needsUpdate: false, // Antigravity updates itself
      account: null, // the CLI does not report the account
      // Known only once the agent process has started.
      ...(this.client.running ? { images: this.client.capabilities.image } : {}),
    };
    const path = await this.deps.findCli();
    if (!path) {
      return { ...base, installed: false, version: null, signedIn: false, message: "Antigravity is not installed" };
    }
    const version = await this.deps.cliVersion(path);
    const signedIn = (await this.deps.runCommand(path, ["login", "--status"], 10_000)).code === 0;
    return { ...base, installed: true, version, signedIn, message: signedIn ? null : "Sign in to Antigravity" };
  }

  /** Runs `agy login` (it opens the browser itself); `loginPending` until it exits. Nothing to show the page. */
  async login(): Promise<Record<string, never>> {
    const path = await this.deps.findCli();
    if (!path) throw new ProviderNotReady("Antigravity is not installed");
    this.cancelLogin(); // a new login replaces a pending one
    const proc = this.deps.spawn(path, ["login"], { stdio: "ignore", windowsHide: true });
    this.login_ = proc;
    const timer = setTimeout(() => proc.kill(), LOGIN_TIMEOUT_MS);
    const finished = () => {
      clearTimeout(timer);
      if (this.login_ !== proc) return; // already replaced / cancelled
      this.login_ = null;
      void this.emitStatus();
    };
    proc.on("exit", finished);
    proc.on("error", finished);
    return {};
  }

  cancelLogin(): void {
    const p = this.login_;
    this.login_ = null;
    p?.kill();
  }

  private async emitStatus(): Promise<void> {
    const s = await this.status();
    const e: AgentEvent = { type: "status", provider: "antigravity", ready: s.installed && s.signedIn, message: s.message ?? undefined };
    for (const cb of this.statusCbs) cb(e);
  }

  // -- sessions ----------------------------------------------------------------

  async startChat(chat: Chat, cwd: string, instructions: string, mcpUrl: string): Promise<string> {
    await this.client.start();
    const caps = this.client.capabilities;
    if (!caps.mcpHttp) await this.registerMcpOnce();
    const mcpServers = caps.mcpHttp ? [{ type: "http", name: "xrpcode", url: mcpUrl, headers: [] }] : [];
    if (chat.providerSession && caps.loadSession) {
      try {
        // Updates replayed while loading are ignored: no turn is registered for the session yet.
        const r = await this.client.request("session/load", { sessionId: chat.providerSession, cwd, mcpServers });
        this.readModels(chat.providerSession, r);
        return chat.providerSession;
      } catch {
        /* the session is gone: start a new one below (chats.ts shows the note) */
      }
    }
    const r = await this.client.request("session/new", { cwd, mcpServers });
    const sessionId = String(r.sessionId);
    this.firstPromptInstructions.set(sessionId, instructions);
    this.readModels(sessionId, r);
    return sessionId;
  }

  /** Remembers the `models` field of a `session/new` / `session/load` result (optional in ACP). */
  private readModels(sessionId: string, result: Json | null): void {
    const models = result?.models;
    if (!Array.isArray(models?.availableModels)) return;
    if (models.currentModelId) this.sessionModel.set(sessionId, String(models.currentModelId));
    this.modelList = (models.availableModels as Json[]).map((m) => ({
      id: String(m.modelId),
      label: String(m.name || m.modelId),
      description: String(m.description ?? ""),
      isDefault: m.modelId === models.currentModelId,
    }));
  }

  async models(): Promise<AgentModel[]> {
    return this.modelList;
  }

  /** Switches the session to the chat's model when it uses another one. */
  private async applyModel(sessionId: string, chat: Chat): Promise<void> {
    const wanted = chat.model ?? this.modelList.find((m) => m.isDefault)?.id;
    if (!wanted || this.modelList.length === 0 || this.sessionModel.get(sessionId) === wanted) return;
    await this.client.request("session/set_model", { sessionId, modelId: wanted });
    this.sessionModel.set(sessionId, wanted);
  }

  /** `agy mcp add xrpcode <url>` once, unless `agy mcp list` already shows it. No user step. */
  private async registerMcpOnce(): Promise<void> {
    if (this.mcpRegistered) return;
    const path = await this.deps.findCli();
    if (!path) return;
    const list = await this.deps.runCommand(path, ["mcp", "list"], 15_000);
    if (!/xrpcode/.test(list.stdout)) await this.deps.runCommand(path, ["mcp", "add", "xrpcode", this.deps.mcpUrl], 15_000);
    this.mcpRegistered = true;
  }

  async send(chat: Chat, text: string, emit: (e: AgentEvent) => void, images: LocalImage[] = []): Promise<void> {
    const sessionId = chat.providerSession;
    if (!sessionId) throw new Error("The chat has no Antigravity session");
    const path = await this.deps.findCli();
    if (!path) throw new ProviderNotReady("Antigravity is not installed");
    if ((await this.deps.runCommand(path, ["login", "--status"], 10_000)).code !== 0) throw new ProviderNotReady("Sign in to Antigravity");

    const state: TurnState = { emit, text: "", thought: "", calls: new Map() };
    this.turns.set(sessionId, state);
    const prompt: Json[] = [];
    const instructions = this.firstPromptInstructions.get(sessionId);
    if (instructions !== undefined) {
      this.firstPromptInstructions.delete(sessionId);
      prompt.push({ type: "text", text: instructions });
    }
    try {
      if (images.length > 0 && !this.client.capabilities.image) throw new Error("Antigravity cannot read images");
      for (const i of images) prompt.push({ type: "image", mimeType: i.mime, data: (await readFile(i.path)).toString("base64") });
      if (text) prompt.push({ type: "text", text });
      await this.applyModel(sessionId, chat);
      // No timeout: the result arrives when the turn ends.
      const r = await this.client.request("session/prompt", { sessionId, prompt }, 0);
      this.flush(state);
      switch (r?.stopReason) {
        case "cancelled":
          emit({ type: "turn_end", reason: "interrupted" });
          break;
        case "refusal":
          emit({ type: "turn_end", reason: "error", error: "The agent refused" });
          break;
        default: // end_turn, max_tokens, max_turn_requests
          emit({ type: "turn_end", reason: "done" });
      }
    } catch (e) {
      this.flush(state);
      emit({ type: "turn_end", reason: "error", error: (e as Error).message });
    } finally {
      this.cancelApprovals(sessionId);
      this.turns.delete(sessionId);
    }
  }

  async interrupt(chat: Chat): Promise<void> {
    const sessionId = chat.providerSession;
    if (!sessionId || !this.turns.has(sessionId)) return;
    this.cancelApprovals(sessionId); // pending permission requests are answered "cancelled"
    await this.client.notify("session/cancel", { sessionId });
  }

  async resolveApproval(requestId: string, decision: ApprovalDecision): Promise<void> {
    this.approvals.get(requestId)?.settle(decision);
  }

  async close(): Promise<void> {
    this.cancelLogin();
    for (const a of [...this.approvals.values()]) a.settle(null);
    this.client.close();
  }

  private cancelApprovals(sessionId: string): void {
    for (const a of [...this.approvals.values()]) if (a.sessionId === sessionId) a.settle(null);
  }

  // -- session/update -> events ----------------------------------------------

  private onNotification(method: string, p: Json): void {
    if (method !== "session/update") return;
    const state = typeof p.sessionId === "string" ? this.turns.get(p.sessionId) : undefined;
    if (!state) return; // e.g. history replayed by session/load
    const u: Json = p.update ?? {};
    switch (u.sessionUpdate) {
      case "agent_message_chunk":
        if (u.content?.type === "text") {
          this.flushThought(state);
          state.text += String(u.content.text);
          state.emit({ type: "delta", text: String(u.content.text) });
        }
        break;
      case "agent_thought_chunk":
        if (u.content?.type === "text") {
          this.flushText(state);
          state.thought += String(u.content.text);
          state.emit({ type: "reasoning_delta", text: String(u.content.text) });
        }
        break;
      case "tool_call":
        // What the agent said before this step belongs above it.
        this.flush(state);
        this.toolCall(state, u);
        break;
      case "tool_call_update":
        this.toolCall(state, u);
        break;
      // plan, user_message_chunk, available_commands_update, ...: not shown.
    }
  }

  /** Turns streamed text / thinking into its final event. ACP does not mark where either ends. */
  private flushText(state: TurnState): void {
    if (state.text) state.emit({ type: "assistant", text: state.text });
    state.text = "";
  }
  private flushThought(state: TurnState): void {
    if (state.thought.trim()) state.emit({ type: "reasoning", text: cutEventText(state.thought) });
    state.thought = "";
  }
  private flush(state: TurnState): void {
    this.flushThought(state);
    this.flushText(state);
  }

  /** Merges a `tool_call` / `tool_call_update` into the turn's record and emits the matching event. */
  private toolCall(state: TurnState, u: Json): void {
    const id = String(u.toolCallId);
    const prev = state.calls.get(id);
    const info: ToolCallInfo = {
      title: u.title ?? prev?.title ?? "tool",
      kind: u.kind ?? prev?.kind ?? "other",
      rawInput: u.rawInput ?? prev?.rawInput,
      status: u.status ?? prev?.status ?? "pending",
    };
    state.calls.set(id, info);
    const content: Json[] = Array.isArray(u.content) ? u.content : [];

    // An edit that carries a diff is shown as a file change card.
    const diffs = content.filter((c) => c.type === "diff");
    if (info.kind === "edit" && diffs.length > 0) {
      diffs.forEach((d, i) =>
        state.emit({
          type: "file_change",
          id: diffs.length > 1 ? `${id}:${i}` : id,
          path: String(d.path),
          diff: cutEventText(unifiedDiff(String(d.path), d.oldText ?? null, String(d.newText ?? ""))),
          status: info.status,
        }),
      );
      return;
    }

    const finished = info.status === "completed" || info.status === "failed";
    // Updates that only repeat "running" add nothing; the first `tool_call` already showed the card.
    if (u.sessionUpdate === "tool_call_update" && !finished) return;
    state.emit({
      type: "tool",
      id,
      name: info.title,
      input: info.rawInput === undefined ? undefined : JSON.stringify(info.rawInput),
      status: !finished ? "running" : info.status === "failed" ? "error" : "done",
      output: finished ? cutEventText(toolOutput(content, u.rawOutput)) : undefined,
    });
  }

  // -- agent -> client requests (permissions) --------------------------------

  private async onServerRequest(method: string, p: Json): Promise<unknown> {
    if (method !== "session/request_permission") throw new AcpError(-32601, "not supported");
    const options: Json[] = Array.isArray(p.options) ? p.options : [];
    const byKind = (kind: string) => options.find((o) => o.kind === kind)?.optionId as string | undefined;
    const select = (optionId: string | undefined) =>
      optionId ? { outcome: { outcome: "selected", optionId } } : { outcome: { outcome: "cancelled" } };

    const sessionId = String(p.sessionId);
    const state = this.turns.get(sessionId);
    if (!state) return select(undefined); // no turn is running: nobody could answer

    // What we know about the call: the request's fields over what earlier updates told us.
    const known = state.calls.get(String(p.toolCall?.toolCallId));
    const title = String(p.toolCall?.title ?? known?.title ?? "Run a tool");
    const kind = String(p.toolCall?.kind ?? known?.kind ?? "other");
    const rawInput = p.toolCall?.rawInput ?? known?.rawInput;

    // Our own MCP tools: ApprovalBroker asks the user itself, so allow at once.
    if (isXrpcodeCall(title, rawInput)) return select(byKind("allow_once") ?? options[0]?.optionId);

    const detail = rawInput === undefined ? "" : cutEventText(typeof rawInput === "string" ? rawInput : JSON.stringify(rawInput, null, 2));
    const decision = await this.ask(sessionId, state, kind === "edit" || kind === "delete" || kind === "move" ? "file" : "command", title, detail);
    if (decision === null) return select(undefined);
    if (decision === "accept") return select(byKind("allow_once"));
    if (decision === "accept_for_chat") return select(byKind("allow_always") ?? byKind("allow_once"));
    return select(byKind("reject_once") ?? byKind("reject_always"));
  }

  /** Emits an `approval_request` into the turn and waits for the user (`null` = turn cancelled). */
  private ask(sessionId: string, state: TurnState, kind: "command" | "file", summary: string, detail: string): Promise<ApprovalDecision | null> {
    const requestId = randomUUID();
    return new Promise((resolve) => {
      this.approvals.set(requestId, {
        sessionId,
        settle: (d) => {
          this.approvals.delete(requestId);
          resolve(d);
        },
      });
      state.emit({ type: "approval_request", requestId, kind, summary, detail });
    });
  }
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/** Does this permission request belong to the `xrpcode` MCP server? */
function isXrpcodeCall(title: string, rawInput: unknown): boolean {
  if (/xrpcode/i.test(title) || XRP_TOOL_NAMES.has(title.trim())) return true;
  return rawInput !== undefined && /xrpcode/i.test(typeof rawInput === "string" ? rawInput : JSON.stringify(rawInput));
}

/** Text of a finished tool call: its text content blocks, else the raw output as JSON. */
function toolOutput(content: Json[], rawOutput: unknown): string {
  const texts = content.filter((c) => c.type === "content" && c.content?.type === "text").map((c) => String(c.content.text));
  if (texts.length > 0) return texts.join("\n");
  if (rawOutput === undefined) return "";
  return typeof rawOutput === "string" ? rawOutput : JSON.stringify(rawOutput);
}

/** A whole-file unified diff (`oldText` null = new file). Simple on purpose: one hunk, no context trimming. */
function unifiedDiff(path: string, oldText: string | null, newText: string): string {
  const lines = (s: string) => (s === "" ? [] : s.replace(/\n$/, "").split("\n"));
  const oldLines = oldText === null ? [] : lines(oldText);
  const newLines = lines(newText);
  return [
    `--- ${oldText === null ? "/dev/null" : path}`,
    `+++ ${path}`,
    `@@ -${oldLines.length ? 1 : 0},${oldLines.length} +${newLines.length ? 1 : 0},${newLines.length} @@`,
    ...oldLines.map((l) => `-${l}`),
    ...newLines.map((l) => `+${l}`),
  ].join("\n");
}
