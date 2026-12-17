// File operations shared by the dialogs, the file tree and backups
// (specs/coding-panel.md -> "file-ops.ts"). Everything works on a `FileSource`, so it
// behaves the same on the robot and on the local workspace.
import JSZip from "jszip";
import { isSystemPath } from "@xrpcode/core";
import { baseName, joinPath, parentOf, type FileSource } from "./file-source";
import { kindForPath, type TabKind } from "./store";

/** Largest file the editors open (larger files can only be exported). */
export const MAX_EDIT_BYTES = 256 * 1024;
/** Largest file accepted by "Upload Files". */
export const MAX_UPLOAD_BYTES = 1024 * 1024;

/** Error with a machine-readable code (`exists`, `invalid_name`, `too_large`, `into_itself`, `system`). */
export class FileOpError extends Error {
  constructor(
    readonly code: "exists" | "invalid_name" | "too_large" | "into_itself" | "system",
    message: string,
  ) {
    super(message);
    this.name = "FileOpError";
  }
}

const encoder = new TextEncoder();
export const encodeText = (text: string): Uint8Array => encoder.encode(text);

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/** Name rules of every dialog: not empty, no `/`, not starting with `.`. Returns an error message or `null`. */
export function validateName(name: string): string | null {
  if (name.trim() === "") return "The name must not be empty.";
  if (name.includes("/")) return "The name must not contain '/'.";
  if (name.startsWith(".")) return "The name must not start with '.'.";
  return null;
}

/** New File adds `.py` / `.blocks` / `.md` when the name lacks it. */
export type NewFileType = "python" | "blocks" | "markdown";

const EXTENSIONS: Record<NewFileType, string> = { python: ".py", blocks: ".blocks", markdown: ".md" };

export function withExtension(name: string, type: NewFileType): string {
  const ext = EXTENSIONS[type];
  return name.toLowerCase().endsWith(ext) ? name : name + ext;
}

/** True when `path` exists (checked with one `list` of its parent). */
export async function exists(source: FileSource, path: string): Promise<boolean> {
  try {
    return (await source.list(parentOf(path))).some((e) => e.name === baseName(path));
  } catch {
    return false; // a missing parent folder means the file is missing too
  }
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/**
 * Reads a file for an editor tab: text files within the size limit open in their editor,
 * everything else (too large, not UTF-8, unknown type) becomes a read-only binary tab.
 */
export async function loadFile(
  source: FileSource,
  path: string,
): Promise<{ text: string; kind: TabKind; note?: string }> {
  const kind = kindForPath(path);
  const data = await source.read(path);
  if (kind === "binary") return { text: "", kind, note: `Binary file (${data.length} bytes)` };
  if (data.length > MAX_EDIT_BYTES) {
    return { text: "", kind: "binary", note: `File too large to edit (${data.length} bytes); export it instead` };
  }
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(data), kind };
  } catch {
    return { text: "", kind: "binary", note: `Binary file (${data.length} bytes)` };
  }
}

/** Every file below `root`, depth-first, one `list` per folder. */
export async function walk(source: FileSource, root: string, includeSystem = false): Promise<string[]> {
  const out: string[] = [];
  const visit = async (dir: string) => {
    for (const entry of await source.list(dir)) {
      const path = joinPath(dir, entry.name);
      if (!includeSystem && isSystemPath(path)) continue;
      if (entry.type === "dir") await visit(path);
      else out.push(path);
    }
  };
  await visit(root);
  return out;
}

// ---------------------------------------------------------------------------
// Copy / move / convert
// ---------------------------------------------------------------------------

/** Copies one file (XRPWeb `copyfiledlg`); refuses an existing `dst` unless `overwrite`. */
export async function copyFile(source: FileSource, src: string, dst: string, overwrite = false): Promise<void> {
  if (!overwrite && (await exists(source, dst))) throw new FileOpError("exists", `${dst} already exists`);
  await source.write(dst, await source.read(src));
}

/** Clipboard entry of Cut / Copy (same shape as the store's `clipboard`). */
export interface ClipboardEntry {
  op: "copy" | "cut";
  path: string;
  isDir: boolean;
}

/** True when `path` is `folder` itself or lies below it. */
const isInside = (path: string, folder: string) => path === folder || path.startsWith(folder === "/" ? "/" : folder + "/");

/**
 * Copies a file, or a folder with everything below it (one `list` per folder).
 * Refuses an existing `dst` and a folder copied into itself.
 */
export async function copyEntry(source: FileSource, src: string, dst: string, isDir: boolean): Promise<void> {
  if (!isDir) return copyFile(source, src, dst);
  if (isInside(dst, src)) throw new FileOpError("into_itself", `${src} cannot be copied into itself`);
  if (await exists(source, dst)) throw new FileOpError("exists", `${dst} already exists`);
  await source.mkdir(dst);
  for (const entry of await source.list(src)) {
    await copyEntry(source, joinPath(src, entry.name), joinPath(dst, entry.name), entry.type === "dir");
  }
}

/** Moves `src` into `dstFolder` (keeping its name) and returns the new path. */
export async function moveEntry(source: FileSource, src: string, dstFolder: string): Promise<string> {
  if (isSystemPath(src) || isSystemPath(dstFolder)) throw new FileOpError("system", "System files cannot be changed");
  if (parentOf(src) === dstFolder) return src; // already there: nothing to do
  if (isInside(dstFolder, src)) throw new FileOpError("into_itself", `${src} cannot be moved into itself`);
  const dst = joinPath(dstFolder, baseName(src));
  if (await exists(source, dst)) throw new FileOpError("exists", `${dst} already exists`);
  await source.rename(src, dst);
  return dst;
}

/**
 * `name` when it is free in `folder`, else the VS Code-style `"<stem> copy<ext>"`,
 * `"<stem> copy 2<ext>"`, ... (one `list` of the folder).
 */
export async function freeCopyName(source: FileSource, folder: string, name: string): Promise<string> {
  const entries = await source.list(folder);
  const taken = new Set(entries.map((e) => e.name));
  if (!taken.has(name)) return name;
  // Only files have an extension; a folder named "v1.2" is entirely stem. The caller
  // cannot say which it is, so use the listing.
  const isDir = entries.find((e) => e.name === name)?.type === "dir";
  const dot = isDir ? -1 : name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  for (let n = 1; ; n++) {
    const candidate = `${stem} copy${n === 1 ? "" : " " + n}${ext}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** Copies `path` next to itself under a free "copy" name; returns the new path. */
export async function duplicate(source: FileSource, path: string, isDir: boolean): Promise<string> {
  const folder = parentOf(path);
  const dst = joinPath(folder, await freeCopyName(source, folder, baseName(path)));
  await copyEntry(source, path, dst, isDir);
  return dst;
}

/** Pastes the clipboard into `folder`: copy gets a free name, cut moves (an existing name is refused). */
export async function paste(source: FileSource, clip: ClipboardEntry, folder: string): Promise<string> {
  if (clip.op === "cut") return moveEntry(source, clip.path, folder);
  const dst = joinPath(folder, await freeCopyName(source, folder, baseName(clip.path)));
  await copyEntry(source, clip.path, dst, clip.isDir);
  return dst;
}

/**
 * "Convert to Python": writes `python` (the `.blocks` file's Python part) next to the
 * blocks file with `.py` instead of `.blocks`. Refuses an existing target unless `overwrite`.
 */
export async function convertToPython(source: FileSource, blocksPath: string, python: string, overwrite = false): Promise<string> {
  const dst = blocksPath.replace(/\.blocks$/i, "") + ".py";
  if (!overwrite && (await exists(source, dst))) throw new FileOpError("exists", `${dst} already exists`);
  await source.write(dst, encodeText(python));
  return dst;
}

// ---------------------------------------------------------------------------
// Computer <-> source
// ---------------------------------------------------------------------------

/**
 * Writes browser `File`s (each <= 1 MB) to `folder/<name>`. `confirmOverwrite(name)` is asked
 * for files that already exist (XRPWeb `uploadfiledlg`); it defaults to refusing.
 * Returns the written paths.
 */
export async function uploadFromComputer(
  source: FileSource,
  folder: string,
  files: File[],
  confirmOverwrite: (name: string) => Promise<boolean> = async () => false,
): Promise<string[]> {
  const written: string[] = [];
  for (const file of files) {
    const err = validateName(file.name);
    if (err) throw new FileOpError("invalid_name", `${file.name}: ${err}`);
    if (file.size > MAX_UPLOAD_BYTES) throw new FileOpError("too_large", `${file.name} is larger than 1 MB`);
    const path = joinPath(folder, file.name);
    if ((await exists(source, path)) && !(await confirmOverwrite(file.name))) continue;
    await source.write(path, new Uint8Array(await file.arrayBuffer()));
    written.push(path);
  }
  return written;
}

/** Saves a blob through a temporary download link (the browser's "save as"). */
export function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoke later: some browsers start the download asynchronously.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Download: a file is saved under its name; a folder becomes `<folder name>.zip` with paths
 * relative to the folder (the root `/` is named `<zipName ?? "robot">.zip`). System paths below
 * the folder are skipped unless the folder itself is one.
 */
export async function download(
  source: FileSource,
  path: string,
  isDir: boolean,
  zipName?: string,
  save: (name: string, blob: Blob) => void = downloadBlob,
): Promise<void> {
  if (!isDir) {
    save(baseName(path), new Blob([(await source.read(path)) as BlobPart]));
    return;
  }
  const zip = new JSZip();
  const files = await walk(source, path, isSystemPath(path));
  for (const f of files) zip.file(path === "/" ? f.slice(1) : f.slice(path.length + 1), await source.read(f));
  save(`${path === "/" ? (zipName ?? "robot") : baseName(path)}.zip`, await zip.generateAsync({ type: "blob" }));
}
