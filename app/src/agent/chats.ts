// Chat metadata and history on disk.
import { appendFile, mkdir, readFile, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { AgentEvent, AgentProviderId, Chat } from "@xrpcode/core";
import { HttpError } from "../errors.js";
import { readJsonFile, writeJsonFile } from "../json-file.js";
import { dataDir } from "../paths.js";

/** Title of a chat before its first message. */
export const DEFAULT_TITLE = "New chat";

export class ChatStore {
  private readonly root: string;
  /** Serializes read-modify-write cycles of `chats.json`. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(root: string = join(dataDir(), "agent", "chats")) {
    this.root = root;
  }

  private get metaPath(): string {
    return join(this.root, "chats.json");
  }

  private logPath(id: string): string {
    return join(this.root, `${id}.jsonl`);
  }

  /** Runs `fn` after every earlier `locked` call finished. */
  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private loadAll(): Promise<Chat[]> {
    return readJsonFile<Chat[]>(this.metaPath, []);
  }

  async create(robotId: string, provider: AgentProviderId): Promise<Chat> {
    return this.locked(async () => {
      const chats = await this.loadAll();
      const chat: Chat = {
        id: randomUUID(),
        robotId,
        provider,
        title: DEFAULT_TITLE,
        created: Date.now(),
        providerSession: null,
        policy: "ask",
        allowedTools: [],
      };
      chats.push(chat);
      await writeJsonFile(this.metaPath, chats);
      return chat;
    });
  }

  /** The robot's chats, newest first. */
  async list(robotId: string): Promise<Chat[]> {
    const chats = await this.loadAll();
    return chats.filter((c) => c.robotId === robotId).sort((a, b) => b.created - a.created);
  }

  async get(id: string): Promise<Chat> {
    const chat = (await this.loadAll()).find((c) => c.id === id);
    if (!chat) throw new HttpError(404, "unknown_chat", "Unknown chat");
    return chat;
  }

  async update(id: string, patch: Partial<Omit<Chat, "id" | "robotId" | "created">>): Promise<Chat> {
    return this.locked(async () => {
      const chats = await this.loadAll();
      const chat = chats.find((c) => c.id === id);
      if (!chat) throw new HttpError(404, "unknown_chat", "Unknown chat");
      Object.assign(chat, patch);
      await writeJsonFile(this.metaPath, chats);
      return chat;
    });
  }

  /** Appends one event to the log (`delta`s are not stored). The first user message names the chat. */
  async append(id: string, event: AgentEvent): Promise<void> {
    if (event.type === "delta") return;
    const chat = await this.get(id);
    await mkdir(this.root, { recursive: true });
    await appendFile(this.logPath(id), JSON.stringify(event) + "\n");
    if (event.type === "user" && chat.title === DEFAULT_TITLE) {
      await this.update(id, { title: event.text.replace(/\s+/g, " ").trim().slice(0, 60) || DEFAULT_TITLE });
    }
  }

  async history(id: string): Promise<AgentEvent[]> {
    await this.get(id);
    let text: string;
    try {
      text = await readFile(this.logPath(id), "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
    const events: AgentEvent[] = [];
    for (const line of text.split("\n")) {
      if (!line) continue;
      try {
        events.push(JSON.parse(line) as AgentEvent);
      } catch {
        /* a half-written last line after a crash: skip it */
      }
    }
    return events;
  }

  async delete(id: string): Promise<void> {
    await this.locked(async () => {
      const chats = await this.loadAll();
      if (!chats.some((c) => c.id === id)) throw new HttpError(404, "unknown_chat", "Unknown chat");
      await writeJsonFile(this.metaPath, chats.filter((c) => c.id !== id));
    });
    await rm(this.logPath(id), { force: true });
  }
}
