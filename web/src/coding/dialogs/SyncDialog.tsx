// Per-file sync between the linked folder and the robot (specs/coding-panel.md -> "SyncDialog").
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import type { FileStatus, RobotSession, SyncState } from "@xrpcode/core";
import { Modal } from "@/site/Modal";
import { useTranslation } from "@/site/i18n";
import { workspaceClient } from "../workspace-client";
import { Button, ErrorLine } from "./common";

// The diff uses Monaco, which is large: loaded only when a file name is clicked.
const SyncDiff = lazy(() => import("./SyncDiff").then((m) => ({ default: m.SyncDiff })));

export interface SyncDialogProps {
  robotId: string;
  session: RobotSession | null;
  /** Right after linking: offers the "which side wins" choice. */
  first?: boolean;
  onClose: () => void;
  /** Called after every action so the panel can reload tabs and the tree. */
  onChanged: () => void;
}

/** Same badges as the file tree. */
const BADGES: Partial<Record<SyncState, string>> = { local_changed: "↑", robot_changed: "↓", conflict: "!", local_only: "+", robot_only: "↓+" };
const ORDER: SyncState[] = ["conflict", "local_changed", "robot_changed", "local_only", "robot_only", "unknown"];

export function SyncDialog({ robotId, session, first, onClose, onChanged }: SyncDialogProps) {
  const { t } = useTranslation();
  const [files, setFiles] = useState<FileStatus[]>([]);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [diffPath, setDiffPath] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const all = (await workspaceClient.status(robotId, !!session)).filter((f) => f.state !== "synced");
      setFiles(all);
      setChecked(new Set(all.map((f) => f.path)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [robotId, session]);
  useEffect(() => {
    void load();
  }, [load]);

  /** Runs one action, reports per-file errors, reloads the list and tells the panel. */
  const run = async (fn: () => Promise<{ errors: Record<string, string> } | unknown>) => {
    setBusy(true);
    setError(null);
    try {
      const r = (await fn()) as { errors?: Record<string, string> } | undefined;
      const errs = Object.entries(r?.errors ?? {});
      if (errs.length) setError(errs.map(([p, m]) => `${p}: ${m}`).join("; "));
      await load();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const paths = files.filter((f) => checked.has(f.path)).map((f) => f.path);
  const robotOnly = files.filter((f) => checked.has(f.path) && f.state === "robot_only").map((f) => f.path);
  const toggle = (p: string) =>
    setChecked((c) => {
      const n = new Set(c);
      if (!n.delete(p)) n.add(p);
      return n;
    });

  const label = (s: SyncState): string =>
    ({
      conflict: t("xrpcode.coding.stateConflict", "Conflicts"),
      local_changed: t("xrpcode.coding.stateLocalChanged", "Changed in the folder"),
      robot_changed: t("xrpcode.coding.stateRobotChanged", "Changed on the robot"),
      local_only: t("xrpcode.coding.stateLocalOnly", "Only in the folder"),
      robot_only: t("xrpcode.coding.stateRobotOnly", "Only on the robot"),
      unknown: t("xrpcode.coding.stateUnknown", "Not compared"),
      synced: "",
    })[s];

  return (
    <Modal title={t("xrpcode.coding.syncTitle", "Sync with the robot")} onClose={onClose}>
      {!session && <p className="banner banner-warning mb-3">{t("xrpcode.coding.syncOffline", "Connect the robot to compare")}</p>}
      {first && (
        <div className="mb-3 rounded-lg border border-line p-3" data-testid="sync-first">
          <p className="mb-2 text-sm">{t("xrpcode.coding.syncFirst", "This folder and the robot differ. Choose which side wins:")}</p>
          <div className="flex flex-wrap gap-2">
            <Button primary disabled={busy || !session} onClick={() => void run(() => workspaceClient.upload(robotId, undefined, true))}>
              {t("xrpcode.coding.syncUploadAll", "Upload folder → robot")}
            </Button>
            <Button disabled={busy || !session} onClick={() => void run(() => workspaceClient.pull(robotId, undefined, true))}>
              {t("xrpcode.coding.syncPullAll", "Pull robot → folder")}
            </Button>
          </div>
        </div>
      )}
      <div className="max-h-64 overflow-auto" data-testid="sync-list">
        {files.length === 0 && <p className="text-sm text-muted">{t("xrpcode.coding.syncNothing", "Everything is in sync.")}</p>}
        {ORDER.map((state) => {
          const group = files.filter((f) => f.state === state);
          if (!group.length) return null;
          return (
            <section key={state} className="mb-2" aria-label={label(state)}>
              <h3 className="label mb-1">{label(state)}</h3>
              {group.map((f) => (
                <div key={f.path} className="flex items-center gap-2 py-0.5 text-sm">
                  <input type="checkbox" aria-label={f.path} checked={checked.has(f.path)} onChange={() => toggle(f.path)} />
                  <span className="w-6 text-muted" aria-hidden>
                    {BADGES[f.state]}
                  </span>
                  <button className="truncate text-left hover:underline" onClick={() => setDiffPath(f.path)}>
                    {f.path}
                  </button>
                </div>
              ))}
            </section>
          );
        })}
      </div>
      {diffPath && (
        <Suspense fallback={null}>
          <SyncDiff robotId={robotId} session={session} path={diffPath} />
        </Suspense>
      )}
      <ErrorLine message={error} />
      {confirmDelete && (
        <div role="alertdialog" className="banner banner-danger mt-3 flex items-center justify-between gap-2">
          <span>{t("xrpcode.coding.syncDeleteConfirm", "Delete {{n}} files on the robot? This cannot be undone.", { n: robotOnly.length })}</span>
          <span className="flex gap-2">
            <Button onClick={() => setConfirmDelete(false)}>{t("xrpcode.coding.cancel", "Cancel")}</Button>
            <Button
              primary
              onClick={() => {
                setConfirmDelete(false);
                void run(() => workspaceClient.deleteOnRobot(robotId, robotOnly));
              }}
            >
              {t("xrpcode.coding.syncDeleteOk", "Delete")}
            </Button>
          </span>
        </div>
      )}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button disabled={busy || !session || robotOnly.length === 0} onClick={() => setConfirmDelete(true)}>
          {t("xrpcode.coding.syncDelete", "Delete on robot")}
        </Button>
        <Button disabled={busy || !session || paths.length === 0} onClick={() => void run(() => workspaceClient.pull(robotId, paths, true))}>
          {t("xrpcode.coding.pull", "Pull")}
        </Button>
        <Button primary disabled={busy || !session || paths.length === 0} onClick={() => void run(() => workspaceClient.upload(robotId, paths, true))}>
          {t("xrpcode.coding.upload", "Upload")}
        </Button>
        <Button onClick={onClose}>{t("xrpcode.coding.close", "Close")}</Button>
      </div>
    </Modal>
  );
}
