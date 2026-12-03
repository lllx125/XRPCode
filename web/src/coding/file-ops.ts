// File operations shared by the dialogs, the file tree and backups
// (specs/coding-panel.md -> "file-ops.ts"). Everything works on a `FileSource`, so it
// behaves the same on the robot and on the local workspace.
import JSZip from "jszip";
import { isSystemPath } from "@xrpcode/core";
import { baseName, joinPath, parentOf, type FileSource } from "./file-source";
import { kindForPath, useCodingStore, type Tab, type TabKind } from "./store";

/** Largest file the editors open (larger files can only be exported). */
export const MAX_EDIT_BYTES = 256 * 1024;
/** Largest file accepted by "Upload Files". */
export const MAX_UPLOAD_BYTES = 1024 * 1024;

/** Error with a machine-readable code (`exists`, `invalid_name`, `too_large`). */
export class FileOpError extends Error {
  constructor(
    readonly code: "exists" | "invalid_name" | "too_large",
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

/** New File adds `.py` / `.blocks` when the name lacks it. */
export function withExtension(name: string, type: "python" | "blocks"): string {
  const ext = type === "python" ? ".py" : ".blocks";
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
// Copy / save as
// ---------------------------------------------------------------------------

/** Copies one file (XRPWeb `copyfiledlg`); refuses an existing `dst` unless `overwrite`. */
export async function copyFile(source: FileSource, src: string, dst: string, overwrite = false): Promise<void> {
  if (!overwrite && (await exists(source, dst))) throw new FileOpError("exists", `${dst} already exists`);
  await source.write(dst, await source.read(src));
}

/**
 * Writes the tab's text to `dst`, then the tab becomes `dst` (the old file is unchanged,
 * as in XRPWeb). Refuses an existing `dst` unless `overwrite`.
 */
export async function saveAs(
  source: FileSource,
  robotKey: string,
  tab: Pick<Tab, "path" | "text">,
  dst: string,
  overwrite = false,
): Promise<void> {
  if (!overwrite && (await exists(source, dst))) throw new FileOpError("exists", `${dst} already exists`);
  await source.write(dst, encodeText(tab.text));
  const store = useCodingStore.getState();
  store.renameTab(robotKey, tab.path, dst);
  store.markSaved(robotKey, dst, tab.text);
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
 * "Export to PC": one file is downloaded under its name; a folder or several files become
 * a zip named `<folder or slug>.zip` with paths relative to the folder (or `/`).
 */
export async function exportToComputer(
  source: FileSource,
  paths: string[],
  opts: { slug: string; save?: (name: string, blob: Blob) => void },
): Promise<void> {
  const save = opts.save ?? downloadBlob;
  // Folders expand to their files; a path is a folder when its parent lists it as one.
  const entries: { path: string; rel: string }[] = [];
  let zipBase = opts.slug;
  let single: string | null = null;
  for (const p of paths) {
    const isDir = (await source.list(parentOf(p))).some((e) => e.name === baseName(p) && e.type === "dir");
    if (isDir) {
      if (paths.length === 1) zipBase = baseName(p);
      for (const f of await walk(source, p, true)) {
        entries.push({ path: f, rel: paths.length === 1 ? f.slice(p.length + 1) : f.slice(1) });
      }
    } else {
      entries.push({ path: p, rel: p.slice(1) });
      single = paths.length === 1 ? p : null;
    }
  }
  if (single) {
    save(baseName(single), new Blob([(await source.read(single)) as BlobPart]));
    return;
  }
  const zip = new JSZip();
  for (const e of entries) zip.file(e.rel, await source.read(e.path));
  save(`${zipBase}.zip`, await zip.generateAsync({ type: "blob" }));
}
