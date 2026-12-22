// Chat metadata and history on disk.
import { appendFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { IMAGE_TYPES, MAX_IMAGE_BYTES, isTransientEvent, type AgentEvent, type AgentProviderId, type Chat, type ChatImage, type ImageUpload } from "@xrpcode/core";
import { HttpError } from "../errors.js";
import { readJsonFile, writeJsonFile } from "../json-file.js";
import { dataDir } from "../paths.js";

/** Title of a chat before its first message. */
export const DEFAULT_TITLE = "New chat";

/** Names given by `saveImage`; nothing else is served, so no path can escape the folder. */
const IMAGE_NAME = /^[0-9a-f-]{36}\.(png|jpg|webp)$/;
const EXTENSIONS: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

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

  async create(robotId: string, provider: AgentProviderId, model: string | null = null): Promise<Chat> {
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
        model,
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

  /** Appends one event to the log (transient events are not stored). The first user message names the chat. */
  async append(id: string, event: AgentEvent): Promise<void> {
    if (isTransientEvent(event)) return;
    const chat = await this.get(id);
    await mkdir(this.root, { recursive: true });
    await appendFile(this.logPath(id), JSON.stringify(event) + "\n");
    if (event.type === "user" && chat.title === DEFAULT_TITLE) {
      await this.update(id, { title: event.text.replace(/\s+/g, " ").trim().slice(0, 60) || (event.images?.length ? "Image" : DEFAULT_TITLE) });
    }
  }

  /** Stores an image of a message in the chat's folder (#193). */
  async saveImage(id: string, upload: ImageUpload): Promise<ChatImage> {
    const { mime, data } = upload;
    if (!IMAGE_TYPES.includes(mime) || typeof data !== "string") throw new HttpError(400, "bad_image", "Only PNG, JPEG and WebP images can be sent");
    const bytes = Buffer.from(data, "base64");
    if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) throw new HttpError(400, "bad_image", "An image can have at most 5 MB");
    const name = `${randomUUID()}.${EXTENSIONS[mime]}`;
    await mkdir(join(this.root, id), { recursive: true });
    await writeFile(join(this.root, id, name), bytes);
    return { name, mime };
  }

  /** Absolute path of a stored image. */
  imagePath(id: string, name: string): string {
    if (!IMAGE_NAME.test(name)) throw new HttpError(404, "unknown_image", "Unknown image");
    return join(this.root, id, name);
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
    await rm(join(this.root, id), { recursive: true, force: true }); // images; `id` is a known chat here
  }
}
