// File explorer (specs/coding-panel.md -> "FileTree.tsx", issue #159): lazy folder listing,
// a VS Code style right-click menu, drag and drop to move, keyboard shortcuts, sync badges
// in app mode and the storage bar.
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { ChevronDown, ChevronRight, File as FileIcon, Folder, FolderOpen, Lock, Power } from "lucide-react";
import { isSystemPath, type DirEntry, type FileStatus, type RobotSession } from "@xrpcode/core";
import { Modal } from "@/site/Modal";
import { useTranslation } from "@/site/i18n";
import { blocksPython } from "./blocks-format";
import { Actions, ErrorLine, Field, inputClass } from "./dialogs/common";
import { ConfirmDialog, NewFileDialog, NewFolderDialog, UploadFilesDialog } from "./dialogs/FileDialogs";
import { convertToPython, download, duplicate, FileOpError, moveEntry, paste, validateName } from "./file-ops";
import { baseName, joinPath, parentOf, type FileSource } from "./file-source";
import { FileMenu, type MenuItem } from "./FileMenu";
import { useCodingStore } from "./store";

/** Custom drag type carrying the dragged entry's path. */
const DRAG_TYPE = "application/x-xrpcode-path";
const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);
const MOD = isMac ? "\u2318" : "Ctrl+";

export interface FileTreeProps {
  source: FileSource;
  /** Key of the robot in the coding store (holds the Cut / Copy clipboard). */
  robotKey: string;
  /** App mode: sync state per absolute path. */
  statuses?: Map<string, FileStatus>;
  slug: string;
  /** Bump to re-list every expanded folder (after a run, a pull, ...). */
  refreshKey?: number;
  /** Robot for the storage bar (null: bar hidden). */
  session: RobotSession | null;
  onOpen: (path: string) => void;
  /** A file or folder was renamed / moved / deleted (open tabs must follow). */
  onRenamed: (oldPath: string, newPath: string) => void;
  onDeleted: (path: string) => void;
  /** App mode only: one-file sync actions. */
  onUploadOne?: (path: string) => void;
  onPullOne?: (path: string) => void;
  /** Root-menu entries that open panel-level dialogs. */
  onDrivers?: () => void;
  onBackup?: () => void;
  onRestore?: () => void;
  /** #131: another device controls the robot: no robot reads, no changes (the tree keeps its last listing). */
  readOnly?: boolean;
  /** A program runs on the robot: its files cannot be listed until it ends (#198). */
  running?: boolean;
}

type Dialog =
  | { kind: "newFile" | "newFolder" | "upload"; folder: string; files?: File[] }
  | { kind: "rename" | "delete"; path: string; isDir: boolean }
  | { kind: "replacePy"; blocksPath: string; python: string };

/** What a right-click / shortcut acts on: an entry, or the root folder (empty area). */
interface Target {
  path: string;
  isDir: boolean;
  root: boolean;
}

interface Row {
  path: string;
  isDir: boolean;
  depth: number;
  name: string;
}

const BADGES: Record<string, string> = { local_changed: "\u2191", robot_changed: "\u2193", conflict: "!", local_only: "+", robot_only: "\u2193+" };
const ROOT: Target = { path: "/", isDir: true, root: true };

/** Message for an error shown on the tree's inline error line. */
function errorText(e: unknown, t: (k: string, d: string) => string): string {
  if (e instanceof FileOpError) {
    if (e.code === "exists") return t("xrpcode.coding.errExists", "A file with that name already exists.");
    if (e.code === "into_itself") return t("xrpcode.coding.errIntoItself", "A folder cannot be moved into itself.");
    if (e.code === "system") return t("xrpcode.coding.errSystem", "System files cannot be changed.");
  }
  return e instanceof Error ? e.message : String(e);
}

/** Stable empty values for a robot that has no slice in the store yet. */
const NO_LISTINGS: Record<string, DirEntry[]> = {};
const ROOT_ONLY = ["/"];

export function FileTree(props: FileTreeProps) {
  const { source, robotKey, statuses, refreshKey = 0, session, readOnly = false, running = false } = props;
  const { t } = useTranslation();
  const roTitle = readOnly ? t("xrpcode.readOnly.title", "Read only: controlled by another device") : undefined;
  // Kept in the store, so the tree is still there after visiting another subpage (#198).
  const listings = useCodingStore((s) => s.robots[robotKey]?.listings ?? NO_LISTINGS);
  const expandedDirs = useCodingStore((s) => s.robots[robotKey]?.expanded ?? ROOT_ONLY);
  const expanded = useMemo(() => new Set(expandedDirs), [expandedDirs]);
  /** The robot cannot list files while a program runs; the app's local workspace can. */
  const robotBusy = running && source.kind === "robot";
  const cantList = readOnly || robotBusy;
  const refreshTitle = robotBusy ? t("xrpcode.coding.refreshRunning", "Stop the program to refresh the files") : roTitle;
  const [menu, setMenu] = useState<{ target: Target; x: number; y: number } | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const rowRefs = useRef(new Map<string, HTMLDivElement>());
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const clipboard = useCodingStore((s) => s.robots[robotKey]?.clipboard ?? null);

  // List every expanded folder (initially "/"); re-run on Refresh, refreshKey or expansion.
  // Read only or running: no listing (the last one stays); it is listed once when that ends.
  // A failed listing (robot busy or gone) keeps the last one too.
  useEffect(() => {
    if (cantList) return;
    let alive = true;
    for (const dir of expanded) {
      source
        .list(dir)
        .then((entries) => alive && useCodingStore.getState().setListing(robotKey, dir, entries))
        .catch(() => undefined);
    }
    return () => {
      alive = false;
    };
  }, [source, expanded, refreshKey, version, cantList, robotKey]);

  // Read from the store, not the render, so two calls in a row both count.
  const openDirs = () => useCodingStore.getState().robots[robotKey]?.expanded ?? ROOT_ONLY;
  const setOpenDirs = (dirs: string[]) => useCodingStore.getState().setExpanded(robotKey, dirs);
  const expand = (dir: string) => setOpenDirs([...new Set([...openDirs(), dir])]);
  const toggle = (dir: string) => (openDirs().includes(dir) ? setOpenDirs(openDirs().filter((d) => d !== dir)) : expand(dir));

  /** Visible rows in display order (folders first, then by name; system folders stay collapsed). */
  const rows = useMemo(() => {
    const out: Row[] = [];
    const visit = (dir: string, depth: number) => {
      const sorted = (listings[dir] ?? []).slice().sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "dir" ? -1 : 1));
      for (const entry of sorted) {
        const path = joinPath(dir, entry.name);
        const isDir = entry.type === "dir";
        out.push({ path, isDir, depth, name: entry.name });
        if (isDir && expanded.has(path) && !isSystemPath(path)) visit(path, depth + 1);
      }
    };
    visit("/", 0);
    return out;
  }, [listings, expanded]);

  // The boot file (#156): /start.py, or /start.blocks when there is no /start.py.
  const rootNames = new Set((listings["/"] ?? []).map((e) => e.name));
  const startPath = rootNames.has("start.py") ? "/start.py" : rootNames.has("start.blocks") ? "/start.blocks" : null;

  // ---- actions ---------------------------------------------------------------------------

  /** Runs a file operation; a failure shows on the inline error line. */
  const attempt = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorText(e, t));
    }
  };
  const store = useCodingStore.getState;
  const folderOf = (tg: Target) => (tg.isDir ? tg.path : parentOf(tg.path));

  const setClip = (tg: Target, op: "copy" | "cut") => store().setClipboard(robotKey, { op, path: tg.path, isDir: tg.isDir });

  const doPaste = (folder: string) =>
    attempt(async () => {
      const clip = store().robots[robotKey]?.clipboard;
      if (!clip) return;
      const dst = await paste(source, clip, folder);
      if (clip.op === "cut") {
        props.onRenamed(clip.path, dst);
        store().setClipboard(robotKey, null);
      }
      expand(folder);
      refresh();
    });

  const doDuplicate = (tg: Target) =>
    attempt(async () => {
      await duplicate(source, tg.path, tg.isDir);
      refresh();
    });

  const doMove = (src: string, folder: string) =>
    attempt(async () => {
      const dst = await moveEntry(source, src, folder);
      if (dst !== src) props.onRenamed(src, dst);
      expand(folder);
      refresh();
    });

  const doConvert = (blocksPath: string, python: string, overwrite: boolean) =>
    attempt(async () => {
      const py = await convertToPython(source, blocksPath, python, overwrite);
      refresh();
      props.onOpen(py);
    });

  const startConvert = (tg: Target) =>
    attempt(async () => {
      const text = new TextDecoder().decode(await source.read(tg.path));
      const python = blocksPython(text);
      try {
        const py = await convertToPython(source, tg.path, python);
        refresh();
        props.onOpen(py);
      } catch (e) {
        if (e instanceof FileOpError && e.code === "exists") setDialog({ kind: "replacePy", blocksPath: tg.path, python });
        else throw e;
      }
    });

  const doDownload = (tg: Target) => attempt(() => download(source, tg.path, tg.isDir, props.slug));

  const open = (tg: Target, x: number, y: number) => setMenu({ target: tg, x, y });

  /** Menu items for `tg`, following the lists in the spec. */
  const itemsFor = (tg: Target): MenuItem[] => {
    const system = isSystemPath(tg.path);
    const folder = folderOf(tg);
    const folderIsSystem = isSystemPath(folder);
    const noWrite = readOnly; // everything below that changes something is disabled when read only
    const entry = !tg.root;
    const item = (label: string, onSelect: () => void, disabled = false, shortcut?: string): MenuItem => ({
      label,
      onSelect,
      shortcut,
      disabled: disabled || undefined,
      title: disabled && readOnly ? roTitle : undefined,
    });
    const newItems = [
      item(t("xrpcode.coding.newFileEllipsis", "New File\u2026"), () => setDialog({ kind: "newFile", folder }), noWrite || folderIsSystem),
      item(t("xrpcode.coding.newFolderEllipsis", "New Folder\u2026"), () => setDialog({ kind: "newFolder", folder }), noWrite || folderIsSystem),
      item(t("xrpcode.coding.uploadHereEllipsis", "Upload Files here\u2026"), () => setDialog({ kind: "upload", folder }), noWrite || folderIsSystem),
    ];
    const pasteItem = item(t("xrpcode.coding.paste", "Paste"), () => void doPaste(folder), noWrite || !clipboard || folderIsSystem, `${MOD}V`);
    const out: MenuItem[] = [];
    if (entry && !tg.isDir) out.push(item(t("xrpcode.coding.open", "Open"), () => props.onOpen(tg.path)), "separator");
    if (!entry || tg.isDir) out.push(...newItems, "separator");
    if (entry) {
      out.push(
        item(t("xrpcode.coding.renameEllipsis", "Rename\u2026"), () => setDialog({ kind: "rename", path: tg.path, isDir: tg.isDir }), noWrite || system, "F2"),
        item(t("xrpcode.coding.cut", "Cut"), () => setClip(tg, "cut"), noWrite || system, `${MOD}X`),
        item(t("xrpcode.coding.copy", "Copy"), () => setClip(tg, "copy"), false, `${MOD}C`),
        pasteItem,
        item(t("xrpcode.coding.duplicate", "Duplicate"), () => void doDuplicate(tg), noWrite || system, `${MOD}D`),
        "separator",
      );
      if (!tg.isDir && /\.blocks$/i.test(tg.path)) out.push(item(t("xrpcode.coding.convertToPython", "Convert to Python"), () => void startConvert(tg), noWrite || folderIsSystem));
      out.push(
        item(tg.isDir ? t("xrpcode.coding.downloadFolder", "Download folder") : t("xrpcode.coding.download", "Download"), () => void doDownload(tg)),
        item(t("xrpcode.coding.delete", "Delete"), () => setDialog({ kind: "delete", path: tg.path, isDir: tg.isDir }), noWrite || system, "Del"),
      );
      if (!tg.isDir && props.onUploadOne) out.push("separator", item(t("xrpcode.coding.uploadToRobot", "Upload to robot"), () => props.onUploadOne!(tg.path)));
      if (!tg.isDir && props.onPullOne) out.push(item(t("xrpcode.coding.getRobotVersion", "Get robot version"), () => props.onPullOne!(tg.path)));
    } else {
      out.push(
        pasteItem,
        item(t("xrpcode.coding.downloadAll", "Download all files"), () => void doDownload(tg)),
        item(t("xrpcode.coding.refresh", "Refresh"), refresh, cantList),
        "separator",
        item(t("xrpcode.coding.driversEllipsis", "Drivers\u2026"), () => props.onDrivers?.(), noWrite || !props.onDrivers),
        item(t("xrpcode.coding.backupEllipsis", "Back up to ZIP\u2026"), () => props.onBackup?.(), noWrite || !props.onBackup),
        item(t("xrpcode.coding.restoreEllipsis", "Restore from ZIP\u2026"), () => props.onRestore?.(), noWrite || !props.onRestore),
      );
    }
    // Collapse doubled / leading / trailing separators left by the conditional groups.
    return out.filter((it, i) => it !== "separator" || (i > 0 && out[i - 1] !== "separator" && i < out.length - 1));
  };

  // ---- keyboard --------------------------------------------------------------------------

  const focusRow = (path: string) => {
    setFocused(path);
    rowRefs.current.get(path)?.focus();
  };

  const onRowKey = (e: KeyboardEvent, row: Row) => {
    const tg: Target = { path: row.path, isDir: row.isDir, root: false };
    const system = isSystemPath(row.path);
    const i = rows.findIndex((r) => r.path === row.path);
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    const stop = () => (e.preventDefault(), e.stopPropagation());
    if (e.key === "ArrowDown") {
      stop();
      if (rows[i + 1]) focusRow(rows[i + 1].path);
    }
    else if (e.key === "ArrowUp") {
      stop();
      if (rows[i - 1]) focusRow(rows[i - 1].path);
    }
    else if (e.key === "ArrowRight" && row.isDir) {
      stop();
      if (!expanded.has(row.path)) expand(row.path);
      else if (rows[i + 1]?.depth > row.depth) focusRow(rows[i + 1].path);
    } else if (e.key === "ArrowLeft") {
      stop();
      if (row.isDir && expanded.has(row.path)) toggle(row.path);
      else if (parentOf(row.path) !== "/") focusRow(parentOf(row.path));
    } else if (e.key === "Enter") {
      stop();
      if (row.isDir) toggle(row.path);
      else props.onOpen(row.path);
    }
    else if (e.key === "F2" && !readOnly && !system) {
      stop();
      setDialog({ kind: "rename", path: row.path, isDir: row.isDir });
    }
    else if (e.key === "Delete" && !readOnly && !system) {
      stop();
      setDialog({ kind: "delete", path: row.path, isDir: row.isDir });
    }
    else if (mod && key === "c") {
      stop();
      setClip(tg, "copy");
    }
    else if (mod && key === "x" && !readOnly && !system) {
      stop();
      setClip(tg, "cut");
    }
    else if (mod && key === "v" && !readOnly && !isSystemPath(folderOf(tg))) {
      stop();
      void doPaste(folderOf(tg));
    }
    else if (mod && key === "d" && !readOnly && !system) {
      stop();
      void doDuplicate(tg);
    }
    else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      stop();
      const box = e.currentTarget.getBoundingClientRect();
      open(tg, box.left + 24, box.bottom);
    }
  };

  // ---- drag and drop ---------------------------------------------------------------------

  /** Drop on a folder (or the root): a tree entry moves, files from the computer upload. */
  const onDropInto = (e: DragEvent, folder: string) => {
    e.preventDefault();
    e.stopPropagation();
    setDropTarget(null);
    if (readOnly || isSystemPath(folder)) return;
    const src = e.dataTransfer.getData(DRAG_TYPE);
    if (src) return void doMove(src, folder);
    const files = Array.from(e.dataTransfer.files);
    if (files.length) setDialog({ kind: "upload", folder, files });
  };
  const dragOverFolder = (e: DragEvent, folder: string) => {
    if (readOnly || isSystemPath(folder)) return;
    e.preventDefault();
    e.stopPropagation();
    setDropTarget(folder);
  };

  const renderRow = (row: Row, index: number) => {
    const { path, isDir, depth, name } = row;
    const system = isSystemPath(path);
    const status = statuses?.get(path)?.state;
    const cut = clipboard?.op === "cut" && (path === clipboard.path || path.startsWith(clipboard.path + "/"));
    const tabbable = focused ? focused === path : index === 0;
    return (
      <li key={path} role="none">
        <div
          ref={(el) => void (el ? rowRefs.current.set(path, el) : rowRefs.current.delete(path))}
          role="treeitem"
          aria-expanded={isDir ? expanded.has(path) : undefined}
          aria-selected={focused === path}
          tabIndex={tabbable ? 0 : -1}
          draggable={!system && !readOnly}
          className={`mx-1 flex cursor-pointer items-center gap-1.5 rounded-md px-1 py-1 text-sm outline-none hover:bg-surface-2 focus-visible:ring-1 focus-visible:ring-brand ${system ? "text-muted" : "text-fg"} ${cut ? "opacity-50" : ""} ${dropTarget === path ? "bg-brand-soft ring-1 ring-brand" : ""}`}
          style={{ paddingLeft: depth * 12 + 4 }}
          onFocus={() => setFocused(path)}
          onKeyDown={(e) => onRowKey(e, row)}
          onClick={() => (isDir ? toggle(path) : props.onOpen(path))}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setFocused(path);
            open({ path, isDir, root: false }, e.clientX, e.clientY);
          }}
          onDragStart={(e) => {
            e.dataTransfer.setData(DRAG_TYPE, path);
            e.dataTransfer.effectAllowed = "move";
          }}
          onDragEnd={() => setDropTarget(null)}
          // A file row is not a drop target: drops there fall through to the tree (= its root).
          onDragOver={isDir ? (e) => dragOverFolder(e, path) : undefined}
          onDragLeave={isDir ? () => setDropTarget((d) => (d === path ? null : d)) : undefined}
          onDrop={isDir ? (e) => onDropInto(e, path) : undefined}
        >
          <span className="flex w-4 shrink-0 justify-center text-muted" aria-hidden>
            {isDir ? (expanded.has(path) ? <ChevronDown size={14} /> : <ChevronRight size={14} />) : null}
          </span>
          <span className={`shrink-0 ${isDir ? "text-brand" : "text-muted"}`} aria-hidden>
            {isDir ? expanded.has(path) ? <FolderOpen size={15} /> : <Folder size={15} /> : <FileIcon size={15} />}
          </span>
          <span className="flex-1 truncate" title={path === "/main.py" ? t("xrpcode.coding.bootLauncher", "Boot launcher") : undefined}>
            {name}
          </span>
          {/* One fixed-width icon slot per row, so the lock and the start-file icon line up (#161). */}
          <span className="flex w-4 shrink-0 justify-center">
            {path === startPath ? (
              <span title={t("xrpcode.coding.runsAtBoot", "Runs when the robot turns on")} data-testid="start-badge" className="text-brand">
                <Power size={13} aria-hidden />
              </span>
            ) : system ? (
              <span title={t("xrpcode.coding.readOnly", "Read-only")} data-testid="lock-icon" className="text-muted">
                <Lock size={13} aria-hidden />
              </span>
            ) : null}
          </span>
          {status && BADGES[status] && (
            <span className="chip chip-brand" title={status} data-testid={`status-${path}`}>
              {BADGES[status]}
            </span>
          )}
        </div>
      </li>
    );
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-line px-3 py-1.5">
        <span className="section-title">{t("xrpcode.coding.files", "Files")}</span>
        <button className="btn btn-ghost btn-sm" onClick={refresh} disabled={cantList} title={refreshTitle}>{t("xrpcode.coding.refresh", "Refresh")}</button>
      </div>
      {/* The list fills the pane, so right-click / drop on the empty area below the rows acts on the root. */}
      <ul
        role="tree"
        className={`min-h-0 flex-1 overflow-auto py-1 ${dropTarget === "/" ? "bg-brand-soft" : ""}`}
        onContextMenu={(e) => {
          e.preventDefault();
          open(ROOT, e.clientX, e.clientY);
        }}
        onDragOver={(e) => dragOverFolder(e, "/")}
        onDragLeave={() => setDropTarget((d) => (d === "/" ? null : d))}
        onDrop={(e) => onDropInto(e, "/")}
      >
        {rows.map(renderRow)}
        {robotBusy && !listings["/"] && (
          <li role="none" className="px-3 py-1 text-sm text-muted">
            {t("xrpcode.coding.filesWhileRunning", "Files are shown when the program stops.")}
          </li>
        )}
      </ul>
      {error && (
        <div role="alert" className="flex items-center justify-between gap-2 border-t border-line bg-surface px-3 py-1 text-xs text-danger">
          <span>{error}</span>
          <button className="icon-btn" aria-label={t("xrpcode.coding.close", "Close")} onClick={() => setError(null)}>
            {"\u00d7"}
          </button>
        </div>
      )}
      {session && !readOnly && <StorageBar session={session} refreshKey={refreshKey + version} />}

      {menu && <FileMenu x={menu.x} y={menu.y} items={itemsFor(menu.target)} onClose={() => setMenu(null)} />}

      {dialog?.kind === "newFile" && <NewFileDialog source={source} folder={dialog.folder} onCreated={(p) => (expand(parentOf(p)), refresh(), props.onOpen(p))} onClose={() => setDialog(null)} />}
      {dialog?.kind === "newFolder" && <NewFolderDialog source={source} folder={dialog.folder} onDone={(p) => (expand(parentOf(p)), refresh())} onClose={() => setDialog(null)} />}
      {dialog?.kind === "upload" && <UploadFilesDialog source={source} folder={dialog.folder} initialFiles={dialog.files} onDone={refresh} onClose={() => setDialog(null)} />}
      {dialog?.kind === "rename" && <RenameDialog source={source} path={dialog.path} onDone={(n) => (props.onRenamed(dialog.path, n), refresh())} onClose={() => setDialog(null)} />}
      {dialog?.kind === "replacePy" && (
        <ConfirmDialog
          title={t("xrpcode.coding.convertToPython", "Convert to Python")}
          confirm={t("xrpcode.coding.replace", "Replace")}
          onConfirm={() => doConvert(dialog.blocksPath, dialog.python, true)}
          onClose={() => setDialog(null)}
        >
          {t("xrpcode.coding.replaceConfirm", "Replace {{name}}?", { name: baseName(dialog.blocksPath).replace(/\.blocks$/i, ".py") })}
        </ConfirmDialog>
      )}
      {dialog?.kind === "delete" && (
        <ConfirmDialog
          title={t("xrpcode.coding.delete", "Delete")}
          confirm={t("xrpcode.coding.delete", "Delete")}
          onConfirm={async () => {
            await source.remove(dialog.path);
            props.onDeleted(dialog.path);
            refresh();
          }}
          onClose={() => setDialog(null)}
        >
          {dialog.isDir
            ? t("xrpcode.coding.deleteFolderConfirm", "Delete {{name}} and everything in it?", { name: baseName(dialog.path) })
            : t("xrpcode.coding.deleteConfirm", "Delete {{name}}?", { name: baseName(dialog.path) })}
        </ConfirmDialog>
      )}
    </div>
  );
}

function RenameDialog({ source, path, onDone, onClose }: { source: FileSource; path: string; onDone: (newPath: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState(baseName(path));
  const [error, setError] = useState<string | null>(null);
  const rename = async () => {
    const bad = validateName(name);
    if (bad) return setError(bad);
    const dst = joinPath(parentOf(path), name);
    try {
      await source.rename(path, dst);
      onDone(dst);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <Modal title={t("xrpcode.coding.rename", "Rename")} onClose={onClose}>
      <Field label={t("xrpcode.coding.name", "Name")}>
        <input autoFocus className={inputClass} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <ErrorLine message={error} />
      <Actions onClose={onClose} confirm={t("xrpcode.coding.rename", "Rename")} onConfirm={() => void rename()} />
    </Modal>
  );
}

/** Storage bar: "used / total" from one statvfs call; red above 90% (XRPWeb `calculateAvailableSpace`). */
function StorageBar({ session, refreshKey }: { session: RobotSession; refreshKey: number }) {
  const { t } = useTranslation();
  const [space, setSpace] = useState<{ total: number; free: number } | null>(null);
  useEffect(() => {
    let alive = true;
    session
      .exec("import os;s=os.statvfs('/');print(s[0]*s[2],s[0]*s[3])")
      .then((r) => {
        const [total, free] = r.stdout.trim().split(/\s+/).map(Number);
        if (alive && total && free !== undefined && Number.isFinite(free)) setSpace({ total, free });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [session, refreshKey]);
  if (!space) return null;
  const used = space.total - space.free;
  const pct = Math.round((used / space.total) * 100);
  const kb = (n: number) => `${Math.round(n / 1024)} KB`;
  return (
    <div className="border-t border-line bg-surface px-3 py-2 text-xs text-muted" title={t("xrpcode.coding.storage", "Storage")}>
      <div className="mb-1 h-1.5 w-full overflow-hidden rounded bg-surface-2">
        <div data-testid="storage-fill" className={`h-full rounded ${pct > 90 ? "bg-danger" : "bg-brand"}`} style={{ width: `${pct}%` }} />
      </div>
      <span>
        {kb(used)} / {kb(space.total)}
      </span>
    </div>
  );
}
