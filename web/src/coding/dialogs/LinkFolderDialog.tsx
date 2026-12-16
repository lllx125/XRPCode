// Links the robot to a project folder (specs/coding-panel.md -> "LinkFolderDialog").
// Linking never syncs by itself; the caller opens the Sync dialog afterwards.
import { useState } from "react";
import type { WorkspaceInfo } from "@xrpcode/core";
import { Modal } from "@/site/Modal";
import { useTranslation } from "@/site/i18n";
import { workspaceClient } from "../workspace-client";
import { Button, ErrorLine, Field, inputClass } from "./common";

export interface LinkFolderDialogProps {
  robotId: string;
  slug: string;
  /** The current link, shown at the top. */
  info: WorkspaceInfo | null;
  onLinked: (info: WorkspaceInfo) => void;
  onClose: () => void;
}

export function LinkFolderDialog({ robotId, slug, info, onLinked, onClose }: LinkFolderDialogProps) {
  const { t } = useTranslation();
  const [path, setPath] = useState(info?.path ?? "");
  const [syncRoot, setSyncRoot] = useState(info?.syncRoot ?? ".");
  const [create, setCreate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** Maps the app's error codes to readable text; unknown errors show their message. */
  const describe = (e: unknown): string => {
    const code = (e as { code?: string }).code;
    switch (code) {
      case "not_found":
        return t("xrpcode.coding.linkNotFound", "That folder does not exist. Tick \"Create the folder\" to create it.");
      case "not_a_directory":
        return t("xrpcode.coding.linkNotDir", "That path is a file, not a folder.");
      case "invalid_sync_root":
        return t("xrpcode.coding.linkBadRoot", "The sync root must be a subfolder inside the project folder.");
      default:
        return e instanceof Error ? e.message : String(e);
    }
  };

  const choose = async () => {
    try {
      const picked = await workspaceClient.pickFolder();
      if (picked) setPath(picked);
    } catch (e) {
      setError(describe(e));
    }
  };

  // Clone from GitHub (#157): the app runs `git clone` and the result fills Folder.
  const [cloneUrl, setCloneUrl] = useState("");
  const [cloneParent, setCloneParent] = useState("");
  const chooseParent = async () => {
    try {
      const picked = await workspaceClient.pickFolder();
      if (picked) setCloneParent(picked);
    } catch (e) {
      setError(describe(e));
    }
  };
  const clone = async () => {
    setBusy(true);
    setError(null);
    try {
      setPath(await workspaceClient.gitClone(cloneUrl.trim(), cloneParent.trim()));
    } catch (e) {
      setError(describe(e));
    } finally {
      setBusy(false);
    }
  };

  const link = async () => {
    setBusy(true);
    setError(null);
    try {
      onLinked(await workspaceClient.link(robotId, { path: path.trim(), syncRoot: syncRoot.trim() || ".", create }));
    } catch (e) {
      setError(describe(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t("xrpcode.coding.linkTitle", "Project folder")} onClose={onClose}>
      {info && (
        <p className="mb-3 text-sm text-muted" data-testid="link-current">
          {t("xrpcode.coding.linkCurrent", "{{slug}} is linked to {{path}}", { slug, path: info.path })}
        </p>
      )}
      <Field label={t("xrpcode.coding.linkFolder", "Folder")}>
        <div className="flex gap-2">
          <input className={inputClass} value={path} onChange={(e) => setPath(e.target.value)} placeholder="/home/me/my-robot-project" />
          <Button onClick={() => void choose()}>{t("xrpcode.coding.linkChoose", "Choose…")}</Button>
        </div>
      </Field>
      <details className="mb-3 text-sm">
        <summary className="cursor-pointer">{t("xrpcode.repo.cloneTitle", "Clone from GitHub…")}</summary>
        <div className="mt-2">
          <Field label={t("xrpcode.repo.cloneUrl", "Repository URL")}>
            <input className={inputClass} value={cloneUrl} onChange={(e) => setCloneUrl(e.target.value)} placeholder="https://github.com/owner/repo" />
          </Field>
          <Field label={t("xrpcode.repo.cloneParent", "Parent folder")}>
            <div className="flex gap-2">
              <input className={inputClass} value={cloneParent} onChange={(e) => setCloneParent(e.target.value)} />
              <Button onClick={() => void chooseParent()}>{t("xrpcode.repo.chooseParent", "Choose parent…")}</Button>
            </div>
          </Field>
          <Button disabled={busy || !cloneUrl.trim() || !cloneParent.trim()} onClick={() => void clone()}>
            {t("xrpcode.repo.clone", "Clone")}
          </Button>
        </div>
      </details>
      <Field label={t("xrpcode.coding.linkSyncRoot", "Sync root")}>
        <input className={inputClass} value={syncRoot} onChange={(e) => setSyncRoot(e.target.value)} />
        <span className="mt-1 block text-xs text-muted">{t("xrpcode.coding.linkSyncRootHint", "Only this subfolder is copied to the robot")}</span>
      </Field>
      <label className="mb-3 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={create} onChange={(e) => setCreate(e.target.checked)} />
        {t("xrpcode.coding.linkCreate", "Create the folder if it does not exist")}
      </label>
      <p className="mb-3 text-xs text-muted">
        {t(
          "xrpcode.coding.linkIgnored",
          "Never uploaded: dot files and folders, node_modules, __pycache__, venv, README.md, AGENTS.md, CLAUDE.md, LICENSE, and patterns in .xrpignore.",
        )}
      </p>
      <ErrorLine message={error} />
      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={onClose}>{t("xrpcode.coding.cancel", "Cancel")}</Button>
        <Button primary disabled={busy || !path.trim()} onClick={() => void link()}>
          {t("xrpcode.coding.linkAction", "Link")}
        </Button>
      </div>
    </Modal>
  );
}
