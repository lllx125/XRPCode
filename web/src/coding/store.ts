// Editor state that must survive switching subpages (specs/coding-panel.md -> "store.ts"):
// open tabs and the console buffer per robot, plus the global font size.
import { create } from "zustand";
import type { DirEntry, RobotSession } from "@xrpcode/core";

/** Which editor shows a file. */
export type TabKind = "python" | "blocks" | "text" | "binary";

export interface Tab {
  /** Absolute robot path (`/main.py`). */
  path: string;
  kind: TabKind;
  /** Current buffer. Empty for binary tabs. */
  text: string;
  /** Content as last loaded from / saved to the file source. */
  savedText: string;
  dirty: boolean;
  /** Only for `binary` tabs: why the file cannot be edited ("Binary file (N bytes)" ...). */
  note?: string;
}

/** Per-robot slice of the store. */
export interface RobotCodingState {
  tabs: Tab[];
  activePath: string | null;
  /** Last lines of console output; the last element may be an unfinished line. */
  console: string[];
  /** Cut / Copy in the file tree (#159); cleared after a cut is pasted. */
  clipboard: Clipboard | null;
  /** File tree (#198): last listing per folder, and the expanded folders. */
  listings: Record<string, DirEntry[]>;
  expanded: string[];
}

export const MAX_CONSOLE_LINES = 5000;
export const DEFAULT_FONT_SIZE = 14;
export const MIN_FONT_SIZE = 8;
export const MAX_FONT_SIZE = 40;
const FONT_KEY = "xrpcode.fontSize";
const MD_PREVIEW_KEY = "xrpcode.coding.mdPreview";

/** What Cut / Copy put on the file tree's clipboard. */
export interface Clipboard {
  op: "copy" | "cut";
  path: string;
  isDir: boolean;
}

// File types (specs/coding-panel.md -> Shared rules).
const TEXT_EXTENSIONS = [".json", ".txt", ".md", ".csv"];

/** `.py` -> Python editor, `.blocks` -> Blockly, a few text types -> plain text, others binary. */
export function kindForPath(path: string): TabKind {
  const lower = path.toLowerCase();
  if (lower.endsWith(".py")) return "python";
  if (lower.endsWith(".blocks")) return "blocks";
  if (TEXT_EXTENSIONS.some((ext) => lower.endsWith(ext))) return "text";
  return "binary";
}

/** Monaco language id of a text tab. */
export function languageForPath(path: string): "python" | "json" | "markdown" | "plaintext" {
  const lower = path.toLowerCase();
  if (lower.endsWith(".py")) return "python";
  if (lower.endsWith(".json")) return "json";
  if (lower.endsWith(".md")) return "markdown";
  return "plaintext";
}

const emptyRobot = (): RobotCodingState => ({ tabs: [], activePath: null, console: [], clipboard: null, listings: {}, expanded: ["/"] });

function readFontSize(): number {
  try {
    const n = Number(localStorage.getItem(FONT_KEY));
    if (Number.isFinite(n) && n >= MIN_FONT_SIZE && n <= MAX_FONT_SIZE && n > 0) return n;
  } catch {
    /* storage unavailable */
  }
  return DEFAULT_FONT_SIZE;
}

function readMarkdownPreview(): boolean {
  try {
    return localStorage.getItem(MD_PREVIEW_KEY) !== "false";
  } catch {
    return true; // storage unavailable: default on
  }
}

/** Path of `p` after `old` was renamed to `next` (also for entries below a renamed folder), else `p`. */
function movedPath(p: string, old: string, next: string): string {
  if (p === old) return next;
  return p.startsWith(old + "/") ? next + p.slice(old.length) : p;
}

interface CodingStore {
  robots: Record<string, RobotCodingState>;
  fontSize: number;
  /** Show the rendered preview beside `.md` tabs (global). */
  markdownPreview: boolean;

  /** Adds a tab for `path` (or just activates the existing one). */
  openFile(robotKey: string, file: { path: string; text: string; kind?: TabKind; note?: string }): void;
  closeTab(robotKey: string, path: string): void;
  setActive(robotKey: string, path: string): void;
  /** Editor change: updates the buffer and the dirty flag. */
  setText(robotKey: string, path: string, text: string): void;
  /** The buffer was written to the file source. */
  markSaved(robotKey: string, path: string, text: string): void;
  /** Replaces a tab's content with what the file now contains (after Pull / "Use robot version"). */
  reloadTab(robotKey: string, path: string, text: string): void;
  renameTab(robotKey: string, oldPath: string, newPath: string): void;
  /** Appends robot output bytes to the console ring. */
  appendConsole(robotKey: string, bytes: Uint8Array | string): void;
  clearConsole(robotKey: string): void;
  setFontSize(n: number): void;
  setClipboard(robotKey: string, clip: Clipboard | null): void;
  setListing(robotKey: string, dir: string, entries: DirEntry[]): void;
  setExpanded(robotKey: string, dirs: string[]): void;
  setMarkdownPreview(on: boolean): void;
}

/** One streaming UTF-8 decoder per robot so multi-byte characters split across chunks survive. */
const decoders = new Map<string, TextDecoder>();

export const useCodingStore = create<CodingStore>()((set) => {
  /** Applies `fn` to one robot's slice, creating it on first use. */
  const update = (key: string, fn: (r: RobotCodingState) => RobotCodingState) =>
    set((s) => ({ robots: { ...s.robots, [key]: fn(s.robots[key] ?? emptyRobot()) } }));

  return {
    robots: {},
    fontSize: readFontSize(),
    markdownPreview: readMarkdownPreview(),

    openFile: (key, file) =>
      update(key, (r) => {
        if (r.tabs.some((t) => t.path === file.path)) return { ...r, activePath: file.path };
        const tab: Tab = {
          path: file.path,
          kind: file.kind ?? kindForPath(file.path),
          text: file.text,
          savedText: file.text,
          dirty: false,
          note: file.note,
        };
        return { ...r, tabs: [...r.tabs, tab], activePath: file.path };
      }),

    closeTab: (key, path) =>
      update(key, (r) => {
        const i = r.tabs.findIndex((t) => t.path === path);
        if (i < 0) return r;
        const tabs = r.tabs.filter((t) => t.path !== path);
        // Closing the active tab activates its neighbour (as most editors do).
        const activePath = r.activePath === path ? (tabs[Math.min(i, tabs.length - 1)]?.path ?? null) : r.activePath;
        return { ...r, tabs, activePath };
      }),

    setActive: (key, path) => update(key, (r) => (r.tabs.some((t) => t.path === path) ? { ...r, activePath: path } : r)),

    setText: (key, path, text) =>
      update(key, (r) => ({
        ...r,
        tabs: r.tabs.map((t) => (t.path === path ? { ...t, text, dirty: text !== t.savedText } : t)),
      })),

    markSaved: (key, path, text) =>
      update(key, (r) => ({
        ...r,
        tabs: r.tabs.map((t) => (t.path === path ? { ...t, savedText: text, dirty: t.text !== text } : t)),
      })),

    reloadTab: (key, path, text) =>
      update(key, (r) => ({
        ...r,
        tabs: r.tabs.map((t) => (t.path === path ? { ...t, text, savedText: text, dirty: false } : t)),
      })),

    renameTab: (key, oldPath, newPath) =>
      update(key, (r) => ({
        ...r,
        // A renamed folder renames the tabs below it too (`old/x.py` -> `new/x.py`).
        tabs: r.tabs.map((t) => {
          const path = movedPath(t.path, oldPath, newPath);
          return path === t.path ? t : { ...t, path, kind: kindForPath(path) };
        }),
        activePath: r.activePath === null ? null : movedPath(r.activePath, oldPath, newPath),
        clipboard: r.clipboard && { ...r.clipboard, path: movedPath(r.clipboard.path, oldPath, newPath) },
      })),

    appendConsole: (key, bytes) => {
      let text: string;
      if (typeof bytes === "string") {
        text = bytes;
      } else {
        let decoder = decoders.get(key);
        if (!decoder) decoders.set(key, (decoder = new TextDecoder("utf-8")));
        text = decoder.decode(bytes, { stream: true });
      }
      if (!text) return;
      update(key, (r) => {
        const pieces = text.split("\n");
        const lines = r.console.slice();
        // The first piece continues the unfinished last line (if any).
        if (lines.length > 0) lines[lines.length - 1] += pieces[0];
        else lines.push(pieces[0]);
        for (const p of pieces.slice(1)) lines.push(p);
        return { ...r, console: lines.length > MAX_CONSOLE_LINES ? lines.slice(-MAX_CONSOLE_LINES) : lines };
      });
    },

    clearConsole: (key) => update(key, (r) => ({ ...r, console: [] })),

    setClipboard: (key, clip) => update(key, (r) => ({ ...r, clipboard: clip })),

    setListing: (key, dir, entries) => update(key, (r) => ({ ...r, listings: { ...r.listings, [dir]: entries } })),

    setExpanded: (key, dirs) => update(key, (r) => ({ ...r, expanded: dirs })),

    setMarkdownPreview: (on) => {
      try {
        localStorage.setItem(MD_PREVIEW_KEY, String(on));
      } catch {
        /* storage unavailable */
      }
      set({ markdownPreview: on });
    },

    setFontSize: (n) => {
      const size = Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(n)));
      try {
        localStorage.setItem(FONT_KEY, String(size));
      } catch {
        /* storage unavailable: the size still applies for this page load */
      }
      set({ fontSize: size });
    },
  };
});

// ---------------------------------------------------------------------------
// Console subscription
// ---------------------------------------------------------------------------

const subscriptions = new Map<string, { session: RobotSession; unsubscribe: () => void }>();

/**
 * Starts feeding `session`'s console output into the store (once per session object).
 * Called by the panel when a session appears; it is deliberately not tied to the
 * Console component, so output keeps arriving while another subpage is open.
 */
export function ensureConsoleSubscription(robotKey: string, session: RobotSession | null): void {
  const existing = subscriptions.get(robotKey);
  if (existing && existing.session === session) return;
  existing?.unsubscribe();
  subscriptions.delete(robotKey);
  if (!session) return;
  const unsubscribe = session.onConsole((bytes) => useCodingStore.getState().appendConsole(robotKey, bytes));
  subscriptions.set(robotKey, { session, unsubscribe });
}

/** Test helper: forgets every subscription and decoder. */
export function resetConsoleSubscriptions(): void {
  for (const s of subscriptions.values()) s.unsubscribe();
  subscriptions.clear();
  decoders.clear();
}
