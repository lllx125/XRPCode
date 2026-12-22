// Runs chat turns: connects the chat store, the providers and the browser sockets.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { SYSTEM_PATHS, formatSlug, isTransientEvent, shortIdFromId, type AgentEvent, type ApprovalDecision, type Chat, type ImageUpload } from "@xrpcode/core";
import { HttpError } from "../errors.js";
import { PORT } from "../constants.js";
import instructionsTemplate from "./instructions.md";
import type { ApprovalBroker } from "./approvals.js";
import type { ChatStore } from "./chats.js";
import type { AgentProvider, LocalImage } from "./providers/base.js";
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

/**
 * What agents outside the website get as the MCP server's `instructions` (#180). It starts with
 * the most important rules because some clients (Claude Code) cut the text after about 2 KB.
 */
const EXTERNAL_LEAD = `These tools drive a student's XRP robots (MicroPython, XRPLib) through the xrpVibe app.

- \`list_robots\` lists the robots. Pass \`robot\` to choose one when there are several.
- Each robot has a project folder on this computer: \`workspace_status\` returns its path and \`syncRoot\`. Only files under \`syncRoot\` are the robot's. Edit them there, then call \`upload_files\`. \`start.py\` runs when the robot turns on. Follow the folder's AGENTS.md or CLAUDE.md.
- Tools that change or move the robot wait until the student clicks Allow on the robot's page of the XRPCode website, so ask them to keep it open. Never work around a decline.
- The robot moves: keep programs bounded (time limit, stop condition, motors stopped at the end) and call \`stop_program\` when something is wrong. Never edit {systemPaths}.
- Call \`robot_wiring\` before writing code that uses motors or sensors. Do not poll \`read_console\` faster than every 2 seconds.
- Put test programs in \`.xrpcode/tmp/\` and use \`run_scratch\`. Look things up with \`docs_search\` and \`docs_read\`.
- Students are in elementary to high school: plain words, comments in the code, explain a change before you make it.
`;

export function externalInstructions(): string {
  const rules = instructionsTemplate.slice(Math.max(0, instructionsTemplate.indexOf("## Rules")));
  return `${EXTERNAL_LEAD}\n${rules}`.replaceAll("{systemPaths}", SYSTEM_PATHS.join(", "));
}

/** Instruction files of a project, in the order they are added (#184). */
const PROJECT_FILES = ["AGENTS.md", "CLAUDE.md", "GEMINI.md"];
/** Longest text taken from one of them. */
const MAX_PROJECT_FILE = 32 * 1024;

/**
 * The project's own instruction files as a "Project instructions" section, or "" when there are
 * none. Every agent gets the same text. Files that are copies of (or links to) an earlier one
 * are left out.
 */
export async function projectInstructions(folder: string): Promise<string> {
  const sections: string[] = [];
  const seen = new Set<string>();
  for (const name of PROJECT_FILES) {
    const text = (await readFile(join(folder, name), "utf8").catch(() => "")).trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    const cut = text.length > MAX_PROJECT_FILE ? `${text.slice(0, MAX_PROJECT_FILE)}\n… (cut; read ${name} for the rest)` : text;
    sections.push(`### ${name}\n\n${cut}`);
  }
  if (sections.length === 0) return "";
  return `\n\n## Project instructions\n\nFrom the files in the project folder. The rules above win when they disagree.\n\n${sections.join("\n\n")}\n`;
}

/** A message sent while a turn runs waits this long for that turn to end (#197). */
const INTERRUPT_TIMEOUT_MS = 10_000;
/** The interrupt is repeated this often: a turn that is only starting may miss one. */
const INTERRUPT_REPEAT_MS = 500;

interface RunningTurn {
  /** Every event of the turn so far, replayed to sockets that connect late. */
  events: AgentEvent[];
  /** Resolves when the turn ended and its cleanup is finished. */
  done: Promise<void>;
  finish(): void;
}

function newTurn(): RunningTurn {
  let finish: () => void = () => undefined;
  const done = new Promise<void>((resolve) => (finish = resolve));
  return { events: [], done, finish };
}

export class AgentBridge {
  private readonly running = new Map<string, RunningTurn>();
  private readonly sockets = new Map<string, Set<SocketLike>>();
  /** Chats whose provider thread was prepared by this process. */
  private readonly started = new Set<string>();
  /** Serializes disk writes so the stored history keeps the order of the events. */
  private writes: Promise<unknown> = Promise.resolve();
  /** `at` of the last event sent. */
  private lastAt = 0;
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

  /**
   * Starts a turn; returns once it is under way (events arrive through the sockets).
   * A turn that still runs in this chat is interrupted first (#197).
   */
  async send(chatId: string, text: string, uploads: ImageUpload[] = []): Promise<void> {
    const chat = await this.store.get(chatId);
    const provider = this.providers[chat.provider];
    if (!provider) throw new HttpError(404, "unknown_provider", `Unknown provider ${chat.provider}`);
    const images = await Promise.all(uploads.map((u) => this.store.saveImage(chatId, u)));
    await this.endRunningTurn(chatId);
    // Reserve the chat before awaiting anything else so two sends cannot race.
    const turn = newTurn();
    this.running.set(chatId, turn);
    try {
      await this.prepare(chat, provider);
    } catch (e) {
      this.endTurn(chatId);
      throw e;
    }
    this.emit(chatId, images.length > 0 ? { type: "user", text, images } : { type: "user", text });
    const local = images.map((i) => ({ path: this.store.imagePath(chatId, i.name), mime: i.mime }));
    void this.run(chat, provider, text, local);
  }

  /** Interrupts the chat's running turn, if any, and waits until its cleanup is done. */
  private async endRunningTurn(chatId: string): Promise<void> {
    const deadline = Date.now() + INTERRUPT_TIMEOUT_MS;
    // A loop, because another waiting message may start its turn first.
    for (let turn = this.running.get(chatId); turn; turn = this.running.get(chatId)) {
      if (Date.now() >= deadline) throw new HttpError(409, "turn_running", "The agent is still working on the previous message");
      void this.interrupt(chatId).catch(() => undefined);
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([turn.done, new Promise<void>((r) => (timer = setTimeout(r, INTERRUPT_REPEAT_MS)))]);
      clearTimeout(timer);
    }
  }

  /** The chat is free again; wakes the messages waiting for it. */
  private endTurn(chatId: string): void {
    const turn = this.running.get(chatId);
    this.running.delete(chatId);
    turn?.finish();
  }

  /** Starts (or resumes) the provider's thread the first time the chat is used. */
  private async prepare(chat: Chat, provider: AgentProvider): Promise<void> {
    if (this.started.has(chat.id)) return;
    const cwd = await this.workspaces.path(chat.robotId);
    const s = this.manager.summaries().find((r) => r.id === chat.robotId);
    const name = s?.name ?? "robot";
    const slug = s?.name && s.shortId ? formatSlug(s.name, s.shortId) : shortIdFromId(chat.robotId);
    const { syncRoot } = await this.workspaces.info(chat.robotId);
    const instructions = buildInstructions({ name, slug, model: s?.model ?? "XRP", syncRoot }) + (await projectInstructions(cwd));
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

  private async run(chat: Chat, provider: AgentProvider, text: string, images: LocalImage[]): Promise<void> {
    let ended = false;
    const emit = (e: AgentEvent) => {
      if (e.type === "turn_end") ended = true;
      if (e.type === "approval_request") this.owners.set(e.requestId, { chatId: chat.id, provider });
      this.emit(chat.id, e);
    };
    try {
      await provider.send(chat, text, emit, images);
    } catch (e) {
      if (!ended) emit({ type: "turn_end", reason: "error", error: (e as Error).message });
    }
    if (!ended) emit({ type: "turn_end", reason: "done" });
    // Providers learn their session id / allowed tools during the turn; keep them.
    await this.writes; // the history is complete once the turn is no longer "running"
    await this.store
      .update(chat.id, { providerSession: chat.providerSession, allowedTools: chat.allowedTools })
      .catch(() => undefined); // the chat may have been deleted meanwhile
    for (const [id, o] of this.owners) if (o.chatId === chat.id) this.owners.delete(id);
    this.endTurn(chat.id);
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

  /** Stamps the event, stores it (unless transient) and sends it to the chat's sockets. */
  private emit(chatId: string, event: AgentEvent): void {
    this.lastAt = Math.max(Date.now(), this.lastAt + 1);
    const e: AgentEvent = { ...event, at: this.lastAt };
    this.running.get(chatId)?.events.push(e);
    if (!isTransientEvent(e)) {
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
