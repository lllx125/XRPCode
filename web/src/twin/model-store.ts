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

const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** Pure TypeScript SHA-256 (FIPS 180-4) fallback when `crypto.subtle` is absent on plain http (#154). */
function pureSha256Hex(data: Uint8Array): string {
  const padded = new Uint8Array(((data.length + 9 + 63) >> 6) << 6);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(data.length / 0x20000000));
  view.setUint32(padded.length - 4, (data.length << 3) >>> 0);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((x) => x.toString(16).padStart(8, "0")).join("");
}

/** Hex SHA-256 of `data`. Uses `crypto.subtle` in secure contexts and pure TS on plain HTTP (#154). */
export async function sha256Hex(data: Uint8Array): Promise<string> {
  if (globalThis.crypto?.subtle?.digest) {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", data as unknown as ArrayBuffer);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  return pureSha256Hex(data);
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
