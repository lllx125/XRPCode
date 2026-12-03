// Runs chat turns: connects the chat store, the providers and the browser sockets.
import { SYSTEM_PATHS, formatSlug, shortIdFromId, type AgentEvent, type ApprovalDecision, type Chat } from "@xrpcode/core";
import { HttpError } from "../errors.js";
import { PORT } from "../constants.js";
import instructionsTemplate from "./instructions.md";
import type { ApprovalBroker } from "./approvals.js";
import type { ChatStore } from "./chats.js";
import type { AgentProvider } from "./providers/base.js";
import type { ManagerPort, WorkspacesPort } from "./robots.js";

/** The part of a `ws` WebSocket the bridge uses. */
export interface SocketLike {
  send(data: string): void;
  on(event: "close", cb: () => void): void;
}

/** Shown when a provider could not resume the earlier conversation. */
const LOST_MEMORY_NOTE = "Earlier messages are shown above but the agent no longer remembers them";

/** Fills the `{name}` style variables of `instructions.md`. */
export function buildInstructions(info: { name: string; slug: string; model: string; syncRoot: string }): string {
  const vars: Record<string, string> = { ...info, systemPaths: SYSTEM_PATHS.join(", ") };
  return instructionsTemplate.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);
}

interface RunningTurn {
  /** Every event of the turn so far, replayed to sockets that connect late. */
  events: AgentEvent[];
}

export class AgentBridge {
  private readonly running = new Map<string, RunningTurn>();
  private readonly sockets = new Map<string, Set<SocketLike>>();
  /** Chats whose provider thread was prepared by this process. */
  private readonly started = new Set<string>();
  /** Serializes disk writes so the stored history keeps the order of the events. */
  private writes: Promise<unknown> = Promise.resolve();
  /** Provider-issued approval request id -> chat and provider. */
  private readonly owners = new Map<string, { chatId: string; provider: AgentProvider }>();

  constructor(
    private readonly store: ChatStore,
    private readonly providers: Record<string, AgentProvider>,
    private readonly approvals: ApprovalBroker,
    private readonly workspaces: WorkspacesPort,
    private readonly manager: ManagerPort,
  ) {
    approvals.onRequest((chatId, e) => this.emit(chatId, e));
    // Provider-wide status changes (e.g. a Codex sign-in finished) go to every open chat.
    for (const p of Object.values(providers)) p.onStatus((e) => this.broadcastAll(e));
  }

  /** Starts a turn; returns once it is under way (events arrive through the sockets). */
  async send(chatId: string, text: string): Promise<void> {
    if (this.running.has(chatId)) throw new HttpError(409, "turn_running", "The agent is still working on the previous message");
    const chat = await this.store.get(chatId);
    const provider = this.providers[chat.provider];
    if (!provider) throw new HttpError(404, "unknown_provider", `Unknown provider ${chat.provider}`);
    // Reserve the chat before awaiting anything else so two sends cannot race.
    const turn: RunningTurn = { events: [] };
    this.running.set(chatId, turn);
    try {
      await this.prepare(chat, provider);
    } catch (e) {
      this.running.delete(chatId);
      throw e;
    }
    this.emit(chatId, { type: "user", text });
    void this.run(chat, provider, text);
  }

  /** Starts (or resumes) the provider's thread the first time the chat is used. */
  private async prepare(chat: Chat, provider: AgentProvider): Promise<void> {
    if (this.started.has(chat.id)) return;
    const cwd = await this.workspaces.path(chat.robotId);
    const s = this.manager.summaries().find((r) => r.id === chat.robotId);
    const name = s?.name ?? "robot";
    const slug = s?.name && s.shortId ? formatSlug(s.name, s.shortId) : shortIdFromId(chat.robotId);
    const { syncRoot } = await this.workspaces.info(chat.robotId);
    const instructions = buildInstructions({ name, slug, model: s?.model ?? "XRP", syncRoot });
    const mcpUrl = `http://127.0.0.1:${PORT}/mcp?chat=${chat.id}`;
    const before = chat.providerSession;
    const session = await provider.startChat(chat, cwd, instructions, mcpUrl);
    this.started.add(chat.id);
    if (session !== before) {
      chat.providerSession = session || null;
      await this.store.update(chat.id, { providerSession: chat.providerSession });
      // A different id for a chat that had one: the old conversation is lost.
      if (before) this.emit(chat.id, { type: "assistant", text: LOST_MEMORY_NOTE });
    }
  }

  private async run(chat: Chat, provider: AgentProvider, text: string): Promise<void> {
    let ended = false;
    const emit = (e: AgentEvent) => {
      if (e.type === "turn_end") ended = true;
      if (e.type === "approval_request") this.owners.set(e.requestId, { chatId: chat.id, provider });
      this.emit(chat.id, e);
    };
    try {
      await provider.send(chat, text, emit);
    } catch (e) {
      if (!ended) emit({ type: "turn_end", reason: "error", error: (e as Error).message });
    }
    if (!ended) emit({ type: "turn_end", reason: "done" });
    // Providers learn their session id / allowed tools during the turn; keep them.
    await this.writes; // the history is complete once the turn is no longer "running"
    await this.store
      .update(chat.id, { providerSession: chat.providerSession, allowedTools: chat.allowedTools })
      .catch(() => undefined); // the chat may have been deleted meanwhile
    this.running.delete(chat.id);
    for (const [id, o] of this.owners) if (o.chatId === chat.id) this.owners.delete(id);
  }

  async interrupt(chatId: string): Promise<void> {
    if (!this.running.has(chatId)) return;
    const chat = await this.store.get(chatId);
    await this.providers[chat.provider]?.interrupt(chat);
  }

  /** Routes the user's decision to the broker or to the provider that asked. */
  async resolve(requestId: string, decision: ApprovalDecision): Promise<void> {
    if (this.approvals.owns(requestId)) {
      await this.approvals.resolve(requestId, decision);
      return;
    }
    const owner = this.owners.get(requestId);
    if (!owner) return; // already answered or expired
    this.owners.delete(requestId);
    await owner.provider.resolveApproval(requestId, decision);
    this.emit(owner.chatId, { type: "approval_resolved", requestId, decision });
  }

  /** Sends the turn in progress (if any) to the new socket, then every later event. */
  subscribe(chatId: string, socket: SocketLike): void {
    for (const e of this.running.get(chatId)?.events ?? []) socket.send(JSON.stringify(e));
    let set = this.sockets.get(chatId);
    if (!set) this.sockets.set(chatId, (set = new Set()));
    set.add(socket);
    socket.on("close", () => set!.delete(socket));
  }

  /** Stores the event (except deltas, see ChatStore) and sends it to the chat's sockets. */
  private emit(chatId: string, e: AgentEvent): void {
    this.running.get(chatId)?.events.push(e);
    if (e.type !== "delta" && e.type !== "status") {
      this.writes = this.writes.then(() => this.store.append(chatId, e)).catch(() => undefined);
    }
    this.broadcast(this.sockets.get(chatId), e);
  }

  private broadcastAll(e: AgentEvent): void {
    for (const set of this.sockets.values()) this.broadcast(set, e);
  }

  private broadcast(set: Set<SocketLike> | undefined, e: AgentEvent): void {
    const data = JSON.stringify(e);
    for (const s of set ?? []) {
      try {
        s.send(data);
      } catch {
        /* a dead socket is removed by its close handler */
      }
    }
  }

  /** App shutdown: interrupt every running turn and close the providers. */
  async close(): Promise<void> {
    for (const id of [...this.running.keys()]) await this.interrupt(id).catch(() => undefined);
    await Promise.all(Object.values(this.providers).map((p) => p.close().catch(() => undefined)));
  }
}
