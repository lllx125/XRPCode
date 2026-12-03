// Unsaved editor buffers kept in IndexedDB (specs/coding-panel.md -> "drafts.ts").
// A draft remembers the file content it was based on (`baseText`), so reopening can tell
// whether the file changed in the meantime.

const DB_NAME = "xrpcode";
const STORE = "drafts";
const DB_VERSION = 1;

export interface Draft {
  text: string;
  /** File content the user started editing from. */
  baseText: string;
  /** Unix ms. */
  savedAt: number;
}

interface DraftRow extends Draft {
  robotKey: string;
  path: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      // Key = [robotKey, path]; the compound key makes per-robot listing a range query.
      req.result.createObjectStore(STORE, { keyPath: ["robotKey", "path"] });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

/** Runs one request inside a transaction and resolves with its result. */
async function run<T>(mode: IDBTransactionMode, make: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = make(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/** Stores (or replaces) the draft of one file. The caller debounces (500 ms). */
export async function saveDraft(robotKey: string, path: string, text: string, baseText: string): Promise<void> {
  const row: DraftRow = { robotKey, path, text, baseText, savedAt: Date.now() };
  await run("readwrite", (s) => s.put(row));
}

export async function loadDraft(robotKey: string, path: string): Promise<Draft | null> {
  const row = await run<DraftRow | undefined>("readonly", (s) => s.get([robotKey, path]));
  return row ? { text: row.text, baseText: row.baseText, savedAt: row.savedAt } : null;
}

export async function deleteDraft(robotKey: string, path: string): Promise<void> {
  await run("readwrite", (s) => s.delete([robotKey, path]));
}

/** All drafts of one robot, with their paths. */
export async function listDrafts(robotKey: string): Promise<(Draft & { path: string })[]> {
  const rows = await run<DraftRow[]>("readonly", (s) => s.getAll());
  return rows
    .filter((r) => r.robotKey === robotKey)
    .map((r) => ({ path: r.path, text: r.text, baseText: r.baseText, savedAt: r.savedAt }));
}

/** True when the file changed since the draft was started (the user must choose). */
export function isDraftStale(draft: Draft, currentText: string): boolean {
  return draft.baseText !== currentText;
}
