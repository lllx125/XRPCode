// Codex through `codex app-server` (JSON-RPC 2.0 over stdio, one JSON object per line).
// Field names follow `codex app-server generate-json-schema` (checked by codex-schema.test.ts).
import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { cutEventText, type AgentEvent, type AgentModel, type ApprovalDecision, type Chat, type LoginStart, type ProviderInfo } from "@xrpcode/core";
import { CODEX_MIN_VERSION, codexAssetName, compareVersions, installCodex } from "../installers.js";
import { findCodex, spawnCli } from "../spawn-cli.js";
import { ProviderNotReady, type AgentProvider, type LocalImage } from "./base.js";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Raised for a JSON-RPC error response. */
export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

export interface CodexRpcOptions {
  /** Resolves the executable to run (`null` when Codex is not installed). */
  findPath(): Promise<string | null>;
  /** Arguments after the executable; default `["app-server"]`. */
  args?: string[];
  version?: string;
  spawn?: typeof spawnCli;
}

/** JSON-RPC client of one `codex app-server` process; restarts on demand after it died. */
export class CodexRpc {
  private proc: ChildProcess | null = null;
  private starting: Promise<void> | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, { resolve(v: any): void; reject(e: Error): void; timer: NodeJS.Timeout }>(); // eslint-disable-line @typescript-eslint/no-explicit-any
  private notificationCbs: ((method: string, params: Json) => void)[] = [];
  private serverRequestCb: ((method: string, params: Json) => Promise<unknown>) | null = null;
  private closed = false;

  constructor(private readonly opts: CodexRpcOptions) {}

  onNotification(cb: (method: string, params: Json) => void): void {
    this.notificationCbs.push(cb);
  }

  /** `cb` returns the result sent back for a server request; throwing sends a JSON-RPC error. */
  onServerRequest(cb: (method: string, params: Json) => Promise<unknown>): void {
    this.serverRequestCb = cb;
  }

  /** Spawns the process and performs the `initialize` handshake (once; later calls reuse it). */
  start(): Promise<void> {
    if (this.proc && this.proc.exitCode === null) return this.starting ?? Promise.resolve();
    this.closed = false;
    this.starting = this.spawnAndInit().catch((e) => {
      this.kill();
      throw e;
    });
    return this.starting;
  }

  private async spawnAndInit(): Promise<void> {
    const path = await this.opts.findPath();
    if (!path) throw new ProviderNotReady("Codex is not installed");
    const proc = (this.opts.spawn ?? spawnCli)(path, this.opts.args ?? ["app-server"], { stdio: ["pipe", "pipe", "ignore"] });
    this.proc = proc;
    createInterface({ input: proc.stdout! }).on("line", (line) => this.onLine(line));
    proc.on("error", () => this.onExit(proc));
    proc.on("exit", () => this.onExit(proc));
    await this.rawRequest("initialize", {
      clientInfo: { name: "xrpcode", title: "XRPCode", version: this.opts.version ?? "0.1.0" },
    });
    this.write({ method: "initialized" });
  }

  /** Sends a request after making sure the process runs. */
  async request<T = any>(method: string, params: unknown, timeoutMs = 60_000): Promise<T> { // eslint-disable-line @typescript-eslint/no-explicit-any
    await this.start();
    return this.rawRequest(method, params, timeoutMs);
  }

  private rawRequest<T>(method: string, params: unknown, timeoutMs = 60_000): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Codex did not answer ${method} in time`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.write({ id, method, params });
    });
  }

  private write(msg: Json): void {
    this.proc?.stdin?.write(JSON.stringify(msg) + "\n");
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
      clearTimeout(p.timer);
      if (msg.error) p.reject(new RpcError(msg.error.code ?? -1, msg.error.message ?? "Codex error"));
      else p.resolve(msg.result);
    }
  }

  private async answerServerRequest(id: unknown, method: string, params: Json): Promise<void> {
    try {
      if (!this.serverRequestCb) throw new RpcError(-32601, "not supported");
      this.write({ id, result: await this.serverRequestCb(method, params) });
    } catch (e) {
      this.write({ id, error: { code: e instanceof RpcError ? e.code : -32601, message: (e as Error).message || "not supported" } });
    }
  }

  /** The process ended: fail everything waiting for it (the next request restarts it). */
  private onExit(proc: ChildProcess): void {
    if (this.proc !== proc) return;
    this.proc = null;
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error("Codex stopped unexpectedly"));
      this.pending.delete(id);
    }
  }

  /**
   * Stops the process (and fails what waited for it); the next request starts
   * it again, e.g. to pick up a Codex that was just installed or updated.
   */
  restart(): void {
    this.kill();
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error("Codex was restarted"));
      this.pending.delete(id);
    }
  }

  private kill(): void {
    const p = this.proc;
    this.proc = null;
    p?.kill();
  }

  close(): void {
    this.closed = true;
    this.kill();
  }

  get isClosed(): boolean {
    return this.closed;
  }
}

/** State of the turn currently running in one thread. */
interface TurnState {
  emit(e: AgentEvent): void;
  turnId: string | null;
  interruptRequested: boolean;
  end(): void;
}

interface PendingApproval {
  threadId: string;
  settle(decision: ApprovalDecision): void;
}

/** Text of an MCP tool result (`content` blocks). */
function mcpResultText(result: Json | null | undefined): string {
  if (!result) return "";
  const blocks: Json[] = Array.isArray(result.content) ? result.content : [];
  const texts = blocks.filter((b) => b.type === "text").map((b) => String(b.text));
  return texts.length > 0 ? texts.join("\n") : JSON.stringify(result.structuredContent ?? result);
}

export class CodexProvider implements AgentProvider {
  readonly id = "codex" as const;
  readonly label = "Codex";

  private readonly turns = new Map<string, TurnState>();
  private readonly approvals = new Map<string, PendingApproval>();
  private readonly statusCbs: ((e: AgentEvent) => void)[] = [];

  /** Install / update job in progress (shared by repeated clicks). */
  private installJob: Promise<void> | null = null;
  private installError: string | null = null;
  /** `loginId` of a device-code sign-in the user has not finished yet. */
  private loginId: string | null = null;

  constructor(
    private readonly deps: {
      rpc: CodexRpc;
      /** The Codex to use (see `findCodex`), or `null` when none is installed. */
      findCodex(): Promise<{ path: string; version: string } | null>;
      /** Downloads / updates Codex into the app's folder; default `installCodex`. */
      install?(): Promise<string>;
      /** Whether the app can install Codex on this computer; default: a download exists for it. */
      canInstall?: boolean;
    },
  ) {
    deps.rpc.onNotification((method, params) => this.onNotification(method, params));
    deps.rpc.onServerRequest((method, params) => this.onServerRequest(method, params));
  }

  /** Default wiring: Codex from `settings.codexPath`, `PATH` or the app's own folder. */
  static create(settings: { codexPath: string | null }, version?: string): CodexProvider {
    const find = () => findCodex(settings.codexPath);
    const findPath = async () => (await find())?.path ?? null;
    return new CodexProvider({ rpc: new CodexRpc({ findPath, version }), findCodex: find });
  }

  private get rpc(): CodexRpc {
    return this.deps.rpc;
  }

  onStatus(cb: (e: AgentEvent) => void): void {
    this.statusCbs.push(cb);
  }

  async status(): Promise<ProviderInfo> {
    const info: ProviderInfo = {
      id: this.id,
      label: this.label,
      installed: false,
      version: null,
      needsUpdate: false,
      canInstall: this.deps.canInstall ?? codexAssetName(process.platform, process.arch) !== null,
      installing: this.installJob !== null,
      installError: this.installError,
      signedIn: false,
      account: null,
      loginPending: this.loginId !== null,
      message: "Codex is not installed",
    };
    const found = await this.deps.findCodex();
    if (!found) return info;
    info.installed = true;
    info.version = found.version;
    if (compareVersions(found.version, CODEX_MIN_VERSION) < 0) {
      // Too old for the app-server protocol used here: do not even start it.
      return { ...info, needsUpdate: true, message: `Codex ${found.version} is too old; update it` };
    }
    try {
      const r = await this.rpc.request("account/read", { refreshToken: false });
      const a = r.account as Json | null;
      const account = a ? (a.type === "chatgpt" ? (a.email ?? "ChatGPT account") : a.type === "apiKey" ? "API key" : String(a.type)) : null;
      return { ...info, signedIn: a !== null && a !== undefined, account, message: a ? null : "Sign in to Codex" };
    } catch (e) {
      return { ...info, message: `Codex could not be started: ${(e as Error).message}` };
    }
  }

  /**
   * Installs or updates Codex (one job at a time). The running app-server is
   * stopped first (Windows cannot replace a running .exe) and again after, so
   * the next request starts the new binary. Never rejects: a failure is kept
   * in `status().installError`.
   */
  install(): Promise<void> {
    if (this.installJob) return this.installJob;
    this.installError = null;
    this.rpc.restart();
    const job = (async () => {
      try {
        await (this.deps.install ?? (() => installCodex()))();
      } catch (e) {
        this.installError = (e as Error).message || "Could not install Codex";
      } finally {
        this.installJob = null;
        this.rpc.restart();
        await this.emitStatus();
      }
    })();
    this.installJob = job;
    return job;
  }

  /**
   * Starts a sign-in (the WALI flow). ChatGPT: a device code is returned and
   * the page shows the code and opens `verificationUrl` itself (the app opens
   * no browser); completion arrives as `account/login/completed`. A new login
   * cancels a pending one. API key: signs in at once and returns `{}`.
   */
  async login(opts: { apiKey?: string } = {}): Promise<LoginStart> {
    if (opts.apiKey) {
      await this.rpc.request("account/login/start", { type: "apiKey", apiKey: opts.apiKey });
      await this.emitStatus();
      return {};
    }
    await this.cancelLogin();
    const r = await this.rpc.request("account/login/start", { type: "chatgptDeviceCode" });
    this.loginId = typeof r.loginId === "string" ? r.loginId : null;
    return { verificationUrl: String(r.verificationUrl), userCode: String(r.userCode) };
  }

  /** Abandons the pending device-code sign-in (`account/login/cancel`), if any. */
  async cancelLogin(): Promise<void> {
    const loginId = this.loginId;
    if (!loginId) return;
    this.loginId = null;
    await this.rpc.request("account/login/cancel", { loginId }).catch(() => undefined);
  }

  private async emitStatus(): Promise<void> {
    const s = await this.status();
    const e: AgentEvent = { type: "status", provider: "codex", ready: s.installed && s.signedIn, message: s.message ?? undefined };
    for (const cb of this.statusCbs) cb(e);
  }

  async startChat(chat: Chat, cwd: string, instructions: string, mcpUrl: string): Promise<string> {
    const common = {
      cwd,
      approvalPolicy: "on-request",
      sandbox: "workspace-write",
      developerInstructions: instructions,
      config: { "mcp_servers.xrpcode.url": mcpUrl },
    };
    if (chat.providerSession) {
      try {
        await this.rpc.request("thread/resume", { threadId: chat.providerSession, ...common });
        return chat.providerSession;
      } catch {
        /* the thread is gone: start a new one below */
      }
    }
    const r = await this.rpc.request("thread/start", common);
    return String(r.thread.id);
  }

  /** `model/list` without the hidden models (#181). */
  async models(): Promise<AgentModel[]> {
    const r = await this.rpc.request("model/list", { limit: 100 });
    const list: Json[] = Array.isArray(r.data) ? r.data : [];
    return list
      .filter((m) => !m.hidden)
      .map((m) => ({ id: String(m.model), label: String(m.displayName || m.model), description: String(m.description ?? ""), isDefault: m.isDefault === true }));
  }

  send(chat: Chat, text: string, emit: (e: AgentEvent) => void, images: LocalImage[] = []): Promise<void> {
    const threadId = chat.providerSession;
    if (!threadId) return Promise.reject(new Error("The chat has no Codex thread"));
    return new Promise<void>((resolve) => {
      const state: TurnState = {
        emit,
        turnId: null,
        interruptRequested: false,
        end: () => {
          this.turns.delete(threadId);
          resolve();
        },
      };
      this.turns.set(threadId, state);
      const input: Json[] = images.map((i) => ({ type: "localImage", path: i.path }));
      if (text) input.push({ type: "text", text, text_elements: [] });
      // `summary`: without it Codex does not report what it is thinking about.
      this.rpc.request("turn/start", { threadId, input, summary: "auto", ...(chat.model ? { model: chat.model } : {}) }).then(
        (r) => {
          state.turnId = r.turn.id;
          if (state.interruptRequested) void this.rpc.request("turn/interrupt", { threadId, turnId: state.turnId }).catch(() => undefined);
        },
        (e: Error) => {
          emit({ type: "turn_end", reason: "error", error: e.message });
          state.end();
        },
      );
    });
  }

  async interrupt(chat: Chat): Promise<void> {
    const threadId = chat.providerSession;
    const state = threadId ? this.turns.get(threadId) : undefined;
    if (!threadId || !state) return;
    if (state.turnId === null) {
      state.interruptRequested = true; // sent as soon as `turn/start` answered
      return;
    }
    await this.rpc.request("turn/interrupt", { threadId, turnId: state.turnId });
  }

  async resolveApproval(requestId: string, decision: ApprovalDecision): Promise<void> {
    this.approvals.get(requestId)?.settle(decision);
  }

  async close(): Promise<void> {
    for (const a of this.approvals.values()) a.settle("decline");
    this.rpc.close();
  }

  // -- notifications -------------------------------------------------------

  private onNotification(method: string, p: Json): void {
    if (method === "account/login/completed") {
      this.loginId = null;
      void this.emitStatus();
      return;
    }
    const state = typeof p.threadId === "string" ? this.turns.get(p.threadId) : undefined;
    if (!state) return;
    switch (method) {
      case "item/agentMessage/delta":
        state.emit({ type: "delta", text: String(p.delta) });
        break;
      case "item/reasoning/summaryTextDelta":
        state.emit({ type: "reasoning_delta", text: String(p.delta) });
        break;
      case "item/reasoning/summaryPartAdded":
        if (p.summaryIndex > 0) state.emit({ type: "reasoning_delta", text: "\n\n" });
        break;
      case "item/started":
        this.item(state, p.item, false);
        break;
      case "item/completed":
        this.item(state, p.item, true);
        break;
      case "turn/completed": {
        const status = p.turn?.status;
        if (status === "interrupted") state.emit({ type: "turn_end", reason: "interrupted" });
        else if (status === "failed") state.emit({ type: "turn_end", reason: "error", error: p.turn?.error?.message ?? "The turn failed" });
        else state.emit({ type: "turn_end", reason: "done" });
        state.end();
        break;
      }
      case "error":
        if (p.willRetry) break; // Codex retries by itself
        state.emit({ type: "turn_end", reason: "error", error: p.error?.message ?? "Codex reported an error" });
        state.end();
        break;
    }
  }

  /** Maps a thread item to events (`done` = `item/completed`, else `item/started`). */
  private item(state: TurnState, item: Json, done: boolean): void {
    switch (item.type) {
      case "agentMessage":
        if (done) state.emit({ type: "assistant", text: String(item.text) });
        break;
      case "reasoning": {
        const summary = Array.isArray(item.summary) ? item.summary.join("\n\n").trim() : "";
        if (done && summary) state.emit({ type: "reasoning", text: cutEventText(summary) });
        break;
      }
      case "commandExecution": {
        const failed = item.status === "failed" || item.status === "declined";
        state.emit({
          type: "tool",
          id: item.id,
          name: "shell",
          input: item.command,
          status: !done ? "running" : failed ? "error" : "done",
          output: done ? cutEventText(String(item.aggregatedOutput ?? "")) : undefined,
        });
        break;
      }
      case "fileChange": {
        const changes: Json[] = Array.isArray(item.changes) ? item.changes : [];
        changes.forEach((c, i) =>
          state.emit({
            type: "file_change",
            id: `${item.id}:${i}`,
            path: String(c.path),
            diff: cutEventText(String(c.diff ?? "")),
            status: done ? String(item.status) : "inProgress",
          }),
        );
        break;
      }
      case "mcpToolCall": {
        const failed = item.status === "failed";
        state.emit({
          type: "tool",
          id: item.id,
          name: item.server === "xrpcode" ? String(item.tool) : `${item.server}/${item.tool}`,
          input: item.arguments,
          status: !done ? "running" : failed ? "error" : "done",
          output: done ? cutEventText(failed ? String(item.error?.message ?? "failed") : mcpResultText(item.result)) : undefined,
        });
        break;
      }
    }
  }

  // -- server requests (approvals) ------------------------------------------

  private async onServerRequest(method: string, p: Json): Promise<unknown> {
    if (method === "mcpServer/elicitation/request") {
      // The XRP tools ask the user themselves (ApprovalBroker); other MCP servers are not offered.
      return p.serverName === "xrpcode" ? { action: "accept", content: null } : { action: "decline", content: null };
    }
    if (method === "item/commandExecution/requestApproval") {
      const detail = [p.reason, p.cwd ? `in ${p.cwd}` : null].filter(Boolean).join("\n");
      const d = await this.ask(p.threadId, "command", String(p.command ?? p.reason ?? "Run a command"), detail);
      return { decision: toCodexDecision(d) };
    }
    if (method === "item/fileChange/requestApproval") {
      const detail = [p.reason, p.grantRoot ? `Folder: ${p.grantRoot}` : null].filter(Boolean).join("\n");
      const d = await this.ask(p.threadId, "file", "Change files", detail);
      return { decision: toCodexDecision(d) };
    }
    throw new RpcError(-32601, "not supported");
  }

  /** Emits an `approval_request` into the thread's turn and waits for the user. */
  private ask(threadId: string, kind: "command" | "file", summary: string, detail: string): Promise<ApprovalDecision> {
    const state = this.turns.get(threadId);
    if (!state) return Promise.resolve("decline");
    const requestId = randomUUID();
    return new Promise<ApprovalDecision>((resolve) => {
      this.approvals.set(requestId, {
        threadId,
        settle: (d) => {
          this.approvals.delete(requestId);
          resolve(d);
        },
      });
      state.emit({ type: "approval_request", requestId, kind, summary, detail });
    });
  }
}

function toCodexDecision(d: ApprovalDecision): "accept" | "acceptForSession" | "decline" {
  return d === "accept" ? "accept" : d === "accept_for_chat" ? "acceptForSession" : "decline";
}
