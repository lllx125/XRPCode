// Toolbar part of repo mode (specs/coding-panel.md -> "RepoBar.tsx and RepoDialogs.tsx", issue #157).
// Shows "Connect GitHub repo" for custom code, or the linked repository with its state and a Sync button.
// In app mode with a Git folder it also shows the folder's branch and Git pull / Commit & push.
import { useCallback, useEffect, useRef, useState } from "react";
import { Check, GitBranch } from "lucide-react";
import type { GitStatus } from "@xrpcode/core";
import type { CurrentRobot } from "@/site/RobotContext";
import { useTranslation } from "@/site/i18n";
import { workspaceClient } from "../workspace-client";
import { Button } from "../dialogs/common";
import { FileMenu } from "../FileMenu";
import { checkRepo, unlinkRepo, type RepoCheck, type RepoLink } from "./repo-sync";
import { CommitPushDialog, LinkRepoDialog, RepoSyncDialog } from "./RepoDialogs";

export interface RepoBarProps {
  robot: CurrentRobot;
  readOnly: boolean;
  appMode: boolean;
  robotId: string | null;
  /** The panel refreshes the tree and reloads clean tabs. */
  onSynced: () => void;
}

type Dialog = null | "link" | "sync" | "push";

export function RepoBar({ robot, readOnly, appMode, robotId, onSynced }: RepoBarProps) {
  const { t } = useTranslation();
  const session = robot.session;
  const [check, setCheck] = useState<RepoCheck | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [git, setGit] = useState<GitStatus | null>(null);
  const [folder, setFolder] = useState("");
  const [gitBusy, setGitBusy] = useState(false);
  const [gitError, setGitError] = useState<string | null>(null);
  const running = !!session?.running;
  const disabledTitle = readOnly ? t("xrpcode.readOnly.title", "Read only: controlled by another device") : undefined;

  // Check the repo once per session when we are allowed to talk to the robot.
  const runCheck = useCallback(async () => {
    if (!session || readOnly || session.running) return;
    setCheck(await checkRepo(session));
  }, [session, readOnly]);
  const checked = useRef<unknown>(null);
  useEffect(() => {
    if (checked.current === session) return;
    if (!session || readOnly || session.running) return;
    checked.current = session;
    void runCheck();
  }, [session, readOnly, runCheck]);

  // App mode: Git state of the linked folder.
  const refreshGit = useCallback(async () => {
    if (!appMode || !robotId) return setGit(null);
    try {
      setGit(await workspaceClient.gitStatus(robotId));
    } catch {
      setGit(null);
    }
  }, [appMode, robotId]);
  useEffect(() => {
    void refreshGit();
    if (appMode && robotId) {
      void workspaceClient
        .info(robotId)
        .then((i) => setFolder(i.syncRoot === "." ? i.path : `${i.path}/${i.syncRoot}`))
        .catch(() => undefined);
    }
  }, [appMode, robotId, refreshGit]);

  const disabled = readOnly || !session;
  const link = check && check.state !== "custom" ? check.link : null;

  const gitPull = async () => {
    if (!robotId) return;
    setGitBusy(true);
    setGitError(null);
    try {
      setGit(await workspaceClient.gitPull(robotId));
      onSynced();
    } catch (e) {
      setGitError(e instanceof Error ? e.message : String(e));
    } finally {
      setGitBusy(false);
    }
  };

  const unlink = async () => {
    if (!session || !link) return;
    const name = `${link.owner}/${link.repo}`;
    if (!window.confirm(t("xrpcode.repo.unlinkConfirm", "Unlink this robot from {{name}}? Files on the robot stay.", { name }))) return;
    await unlinkRepo(session);
    await runCheck();
  };

  // After linking, show the sync dialog for the new link.
  const [pending, setPending] = useState<RepoLink | null>(null);

  return (
    <div className="hidden items-center gap-2 sm:flex" data-testid="repo-bar">
      {check?.state === "custom" || check === null ? (
        <Button className="btn-sm whitespace-nowrap" disabled={disabled} title={disabledTitle} onClick={() => setDialog("link")}>
          <GitBranch size={14} aria-hidden />
          {t("xrpcode.repo.linkButton", "Connect GitHub repo")}
        </Button>
      ) : (
        <>
          <button
            type="button"
            className="btn btn-ghost btn-sm whitespace-nowrap"
            disabled={disabled}
            title={disabledTitle ?? link?.url}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setMenu({ x: r.left, y: r.bottom });
            }}
          >
            <GitBranch size={14} aria-hidden />
            {chipName(link!)}
          </button>
          <StateBadge check={check} />
          <Button className="btn-sm"
            primary={check.state === "update_available"}
            disabled={disabled || running}
            title={disabledTitle ?? (running ? t("xrpcode.repo.stopToSync", "Stop the program to sync") : undefined)}
            onClick={() => {
              setPending(link);
              setDialog("sync");
            }}
          >
            {t("xrpcode.repo.sync", "Sync")}
          </Button>
        </>
      )}

      {git?.isRepo && (
        <>
          <span className="text-xs text-muted" data-testid="git-state">
            {git.branch}
            {git.behind > 0 && ` ↓${git.behind}`}
            {git.ahead > 0 && ` ↑${git.ahead}`}
            {git.dirty && " •"}
          </span>
          <Button className="btn-sm" disabled={readOnly || gitBusy} title={gitError ?? disabledTitle} onClick={() => void gitPull()}>
            {t("xrpcode.repo.gitPull", "Git pull")}
          </Button>
          <Button className="btn-sm" disabled={readOnly || gitBusy} title={disabledTitle} onClick={() => setDialog("push")}>
            {t("xrpcode.repo.commitPushButton", "Commit & push…")}
          </Button>
        </>
      )}

      {menu && link && (
        <FileMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { label: t("xrpcode.repo.openGithub", "Open on GitHub"), onSelect: () => window.open(link.url, "_blank", "noopener") },
            { label: t("xrpcode.repo.change", "Change…"), onSelect: () => setDialog("link") },
            { label: t("xrpcode.repo.checkAgain", "Check again"), onSelect: () => void runCheck() },
            { label: t("xrpcode.repo.unlink", "Unlink"), onSelect: () => void unlink() },
          ]}
        />
      )}

      {dialog === "link" && session && (
        <LinkRepoDialog
          session={session}
          initial={link}
          onClose={() => setDialog(null)}
          onLinked={(l) => {
            setPending(l);
            setDialog("sync");
          }}
        />
      )}
      {dialog === "sync" && session && pending && (
        <RepoSyncDialog
          session={session}
          link={pending}
          onClose={() => {
            setDialog(null);
            void runCheck();
          }}
          onDone={() => {
            onSynced();
            void runCheck();
          }}
        />
      )}
      {dialog === "push" && robotId && (
        <CommitPushDialog
          robotId={robotId}
          folder={folder}
          remote={git?.remote ?? null}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            void refreshGit();
          }}
        />
      )}
    </div>
  );
}

/** `owner/repo`, plus `@branch` when not main/master and `/root` for a subfolder. */
function chipName(link: RepoLink): string {
  const branch = link.branch === "main" || link.branch === "master" ? "" : `@${link.branch}`;
  return `${link.owner}/${link.repo}${branch}${link.root ? `/${link.root}` : ""}`;
}

function StateBadge({ check }: { check: RepoCheck }) {
  const { t } = useTranslation();
  if (check.state === "up_to_date")
    return (
      <span className="flex items-center gap-1 text-xs text-muted">
        <Check size={12} />
        {t("xrpcode.repo.upToDate", "Up to date")}
      </span>
    );
  if (check.state === "update_available")
    return (
      <span className="flex items-center gap-1 text-xs text-brand">
        <span className="inline-block h-1.5 w-1.5 rounded-full bg-brand" />
        {t("xrpcode.repo.updateAvailable", "Update available")}
      </span>
    );
  if (check.state === "error")
    return (
      <span className="text-xs text-warning" title={check.message}>
        {t("xrpcode.repo.cantCheck", "Can't check")}
      </span>
    );
  return null;
}
