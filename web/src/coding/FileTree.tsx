// File manager (specs/coding-panel.md -> "FileTree.tsx"): lazy folder listing, context
// menu, sync badges in app mode and the storage bar.
import { useCallback, useEffect, useState } from "react";
import { ChevronDown, ChevronRight, File as FileIcon, Folder, FolderOpen } from "lucide-react";
import { isSystemPath, type DirEntry, type FileStatus, type RobotSession } from "@xrpcode/core";
import { Modal } from "@/site/Modal";
import { useTranslation } from "@/site/i18n";
import { Actions, ErrorLine, Field, inputClass } from "./dialogs/common";
import { ConfirmDialog, CopyFileDialog, NewFileDialog, NewFolderDialog, UploadFilesDialog } from "./dialogs/FileDialogs";
import { exportToComputer, validateName } from "./file-ops";
import { baseName, joinPath, parentOf, type FileSource } from "./file-source";

export interface FileTreeProps {
  source: FileSource;
  /** App mode: sync state per absolute path. */
  statuses?: Map<string, FileStatus>;
  slug: string;
  /** Bump to re-list every expanded folder (after a run, a pull, ...). */
  refreshKey?: number;
  /** Robot for the storage bar (null: bar hidden). */
  session: RobotSession | null;
  onOpen: (path: string) => void;
  /** A file or folder was renamed / deleted (open tabs must follow). */
  onRenamed: (oldPath: string, newPath: string) => void;
  onDeleted: (path: string) => void;
  /** App mode only: one-file sync actions. */
  onUploadOne?: (path: string) => void;
  onPullOne?: (path: string) => void;
  /** #131: another device controls the robot: no robot reads, no changes (the tree keeps its last listing). */
  readOnly?: boolean;
}

type Dialog =
  | { kind: "newFile" | "newFolder" | "upload"; folder: string; files?: File[] }
  | { kind: "rename" | "copy" | "delete"; path: string };

const BADGES: Record<string, string> = { local_changed: "↑", robot_changed: "↓", conflict: "!", local_only: "+", robot_only: "↓+" };

export function FileTree(props: FileTreeProps) {
  const { source, statuses, refreshKey = 0, session, readOnly = false } = props;
  const { t } = useTranslation();
  const roTitle = readOnly ? t("xrpcode.readOnly.title", "Read only: controlled by another device") : undefined;
  const [listings, setListings] = useState<Record<string, DirEntry[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set(["/"]));
  const [menu, setMenu] = useState<{ path: string; isDir: boolean; x: number; y: number } | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  // List every expanded folder (initially "/"); re-run on Refresh, refreshKey or expansion.
  // Read only: no listing (the last one stays); becoming controller again re-lists once.
  useEffect(() => {
    if (readOnly) return;
    let alive = true;
    for (const dir of expanded) {
      source
        .list(dir)
        .then((entries) => alive && setListings((l) => ({ ...l, [dir]: entries })))
        .catch(() => alive && setListings((l) => ({ ...l, [dir]: [] })));
    }
    return () => {
      alive = false;
    };
  }, [source, expanded, refreshKey, version, readOnly]);

  const toggle = (dir: string) =>
    setExpanded((e) => {
      const n = new Set(e);
      if (n.has(dir)) n.delete(dir);
      else n.add(dir);
      return n;
    });

  const renderDir = (dir: string, depth: number) =>
    (listings[dir] ?? [])
      .slice()
      .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "dir" ? -1 : 1))
      .map((entry) => {
        const path = joinPath(dir, entry.name);
        const system = isSystemPath(path);
        const isDir = entry.type === "dir";
        const status = statuses?.get(path)?.state;
        return (
          <li key={path}>
            <div
              role="treeitem"
              aria-expanded={isDir ? expanded.has(path) : undefined}
              className={`mx-1 flex cursor-pointer items-center gap-1.5 rounded-md px-1 py-1 text-sm hover:bg-surface-2 ${system ? "text-muted" : "text-fg"}`}
              style={{ paddingLeft: depth * 12 + 4 }}
              onClick={() => (isDir ? toggle(path) : props.onOpen(path))}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ path, isDir, x: e.clientX, y: e.clientY });
              }}
              onDragOver={isDir && !system && !readOnly ? (e) => e.preventDefault() : undefined}
              onDrop={
                isDir && !system && !readOnly
                  ? (e) => {
                      e.preventDefault();
                      const files = Array.from(e.dataTransfer.files);
                      if (files.length) setDialog({ kind: "upload", folder: path, files });
                    }
                  : undefined
              }
            >
              <span className="flex w-4 shrink-0 justify-center text-muted" aria-hidden>
                {isDir ? (expanded.has(path) ? <ChevronDown size={14} /> : <ChevronRight size={14} />) : null}
              </span>
              <span className={`shrink-0 ${isDir ? "text-brand" : "text-muted"}`} aria-hidden>
                {isDir ? expanded.has(path) ? <FolderOpen size={15} /> : <Folder size={15} /> : <FileIcon size={15} />}
              </span>
              <span className="flex-1 truncate">{entry.name}</span>
              {system && <span title={t("xrpcode.coding.readOnly", "Read-only")}>{"🔒"}</span>}
              {status && BADGES[status] && (
                <span className="chip chip-brand" title={status} data-testid={`status-${path}`}>
                  {BADGES[status]}
                </span>
              )}
            </div>
            {isDir && expanded.has(path) && !system && <ul>{renderDir(path, depth + 1)}</ul>}
          </li>
        );
      });

  const act = (d: Dialog) => {
    setMenu(null);
    setDialog(d);
  };
  const folderOf = (path: string, isDir: boolean) => (isDir ? path : parentOf(path));

  return (
    <div className="flex h-full flex-col" onClick={() => setMenu(null)}>
      <div className="flex items-center justify-between border-b border-line px-3 py-1.5">
        <span className="section-title">{t("xrpcode.coding.files", "Files")}</span>
        <button className="btn btn-ghost btn-sm" onClick={refresh} disabled={readOnly} title={roTitle}>{t("xrpcode.coding.refresh", "Refresh")}</button>
      </div>
      <ul role="tree" className="min-h-0 flex-1 overflow-auto py-1" onContextMenu={(e) => e.target === e.currentTarget && e.preventDefault()}>
        {renderDir("/", 0)}
      </ul>
      {session && !readOnly && <StorageBar session={session} refreshKey={refreshKey + version} />}

      {menu && (
        <ul role="menu" className="card fixed z-40 min-w-40 py-1 text-sm shadow-lg" style={{ left: menu.x, top: menu.y }}>
          {(() => {
            const system = isSystemPath(menu.path) || readOnly;
            const folder = folderOf(menu.path, menu.isDir);
            const item = (label: string, fn: () => void, disabled = false) => (
              <li key={label}>
                <button role="menuitem" disabled={disabled} title={disabled ? roTitle : undefined} className="w-full px-3 py-1 text-left hover:bg-brand-soft hover:text-brand disabled:opacity-40" onClick={fn}>
                  {label}
                </button>
              </li>
            );
            return [
              item(t("xrpcode.coding.newFile", "New File"), () => act({ kind: "newFile", folder }), system),
              item(t("xrpcode.coding.newFolder", "New Folder"), () => act({ kind: "newFolder", folder }), system),
              item(t("xrpcode.coding.rename", "Rename"), () => act({ kind: "rename", path: menu.path }), system),
              !menu.isDir && item(t("xrpcode.coding.copyFile", "Copy"), () => act({ kind: "copy", path: menu.path }), readOnly),
              item(t("xrpcode.coding.delete", "Delete"), () => act({ kind: "delete", path: menu.path }), system),
              item(t("xrpcode.coding.exportToPc", "Export to PC"), () => {
                setMenu(null);
                void exportToComputer(source, [menu.path], { slug: props.slug });
              }, readOnly),
              item(t("xrpcode.coding.uploadHere", "Upload Files here"), () => act({ kind: "upload", folder }), system),
              !menu.isDir && props.onUploadOne && item(t("xrpcode.coding.uploadToRobot", "Upload to robot"), () => (setMenu(null), props.onUploadOne!(menu.path))),
              !menu.isDir && props.onPullOne && item(t("xrpcode.coding.getRobotVersion", "Get robot version"), () => (setMenu(null), props.onPullOne!(menu.path))),
            ];
          })()}
        </ul>
      )}

      {dialog?.kind === "newFile" && <NewFileDialog source={source} folder={dialog.folder} onCreated={(p) => (refresh(), props.onOpen(p))} onClose={() => setDialog(null)} />}
      {dialog?.kind === "newFolder" && <NewFolderDialog source={source} folder={dialog.folder} onDone={(p) => (setExpanded((e) => new Set([...e, parentOf(p)])), refresh())} onClose={() => setDialog(null)} />}
      {dialog?.kind === "upload" && <UploadFilesDialog source={source} folder={dialog.folder} initialFiles={dialog.files} onDone={refresh} onClose={() => setDialog(null)} />}
      {dialog?.kind === "copy" && <CopyFileDialog source={source} src={dialog.path} onDone={refresh} onClose={() => setDialog(null)} />}
      {dialog?.kind === "rename" && <RenameDialog source={source} path={dialog.path} onDone={(n) => (props.onRenamed(dialog.path, n), refresh())} onClose={() => setDialog(null)} />}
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
          {t("xrpcode.coding.deleteConfirm", "Delete {{path}}? This cannot be undone.", { path: dialog.path })}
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
