// Local IndexedDB storage, keyed by robot id: thumbnails, and (since #141) only a cache of the
// custom model, whose master copy is /lib/xrpcode/model.glb on the robot (robot-model-file.ts).
// See specs/digital-twin.md -> model-store.ts.

export const MAX_MODEL_BYTES = 20 * 1024 * 1024;
export const MAX_THUMBNAIL_BYTES = 200 * 1024;

const DB_NAME = "xrpcode";
const DB_VERSION = 1;
const MODELS = "twinModels";
const THUMBS = "twinThumbnails";

/** "412 KB", "3.2 MB": sizes in banners and the import dialog (1 MiB prints as "1 MB"). */
export function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} MB`;
  return `${Math.round(n / 1024)} KB`;
}

export interface StoredModel {
  sha256: string;
  bytes: Uint8Array;
}

/** Hex SHA-256 of `data`. */
export async function sha256Hex(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", data as unknown as ArrayBuffer);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      // Other modules may share this database later; only create our own stores.
      for (const name of [MODELS, THUMBS]) {
        if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Runs one request on one object store and resolves with its result. */
async function run<T>(store: string, mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = op(tx.objectStore(store));
      tx.oncomplete = () => resolve(req.result as T);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

class ModelStore {
  private persistAsked = false;
  /** Object URLs handed out by `listThumbnails`, by robot id (revoked when replaced). */
  private urls = new Map<string, string>();

  /** Asks the browser not to evict our data; once, on the first save. */
  private async persist(): Promise<void> {
    if (this.persistAsked) return;
    this.persistAsked = true;
    try {
      await navigator.storage?.persist?.();
    } catch {
      /* not critical */
    }
  }

  async getModel(robotId: string): Promise<StoredModel | null> {
    return (await run<StoredModel | undefined>(MODELS, "readonly", (s) => s.get(robotId))) ?? null;
  }

  async putModel(robotId: string, sha256: string, bytes: Uint8Array): Promise<void> {
    if (bytes.length > MAX_MODEL_BYTES) throw new Error("Simplify the model further in your CAD export");
    if ((await sha256Hex(bytes)) !== sha256) throw new Error("Model checksum does not match");
    await this.persist();
    await run(MODELS, "readwrite", (s) => s.put({ sha256, bytes }, robotId));
  }

  async deleteModel(robotId: string): Promise<void> {
    await run(MODELS, "readwrite", (s) => s.delete(robotId));
  }

  async getThumbnail(robotId: string): Promise<Blob | null> {
    return (await run<Blob | undefined>(THUMBS, "readonly", (s) => s.get(robotId))) ?? null;
  }

  async putThumbnail(robotId: string, blob: Blob): Promise<void> {
    if (blob.size > MAX_THUMBNAIL_BYTES) throw new Error("Thumbnail is larger than 200 KB");
    await this.persist();
    await run(THUMBS, "readwrite", (s) => s.put(blob, robotId));
    this.revoke(robotId);
  }

  /** One object URL per stored thumbnail. A URL given out earlier for the same robot is revoked. */
  async listThumbnails(): Promise<Record<string, string>> {
    const db = await openDb();
    const entries: [string, Blob][] = [];
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(THUMBS, "readonly");
        const cursorReq = tx.objectStore(THUMBS).openCursor();
        cursorReq.onsuccess = () => {
          const c = cursorReq.result;
          if (c) {
            entries.push([String(c.key), c.value as Blob]);
            c.continue();
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
    const out: Record<string, string> = {};
    for (const [id, blob] of entries) {
      this.revoke(id);
      const url = URL.createObjectURL(blob);
      this.urls.set(id, url);
      out[id] = url;
    }
    return out;
  }

  private revoke(robotId: string): void {
    const old = this.urls.get(robotId);
    if (old) {
      URL.revokeObjectURL(old);
      this.urls.delete(robotId);
    }
  }
}

export const modelStore = new ModelStore();
