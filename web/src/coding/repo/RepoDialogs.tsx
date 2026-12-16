// Dialogs of repo mode (specs/coding-panel.md -> "RepoBar.tsx and RepoDialogs.tsx", issue #157):
// link a robot to a GitHub repository, sync it, and (app mode) commit & push the linked folder.
import { useEffect, useState } from "react";
import { Modal } from "@/site/Modal";
import { useTranslation } from "@/site/i18n";
import { workspaceClient } from "../workspace-client";
import { Button, ErrorLine, Field, inputClass } from "../dialogs/common";
import { githubErrorMessage } from "./github";
import { applySync, linkRepo, planSync, writeRepoLink, type RepoLink, type SyncPlan } from "./repo-sync";

type Session = Parameters<typeof linkRepo>[0];

// ---- link ---------------------------------------------------------------------------------------

export interface LinkRepoDialogProps {
  session: Session;
  /** Prefill when changing an existing link. */
  initial?: RepoLink | null;
  onLinked: (link: RepoLink) => void;
  onClose: () => void;
}

/** The link that reproduces `link` in the one-field dialog: `/tree/<branch>[/<root>]` only when needed. */
export function linkUrl(link: Pick<RepoLink, "owner" | "repo" | "branch" | "root">): string {
  const base = `https://github.com/${link.owner}/${link.repo}`;
  const defaultBranch = link.branch === "main" || link.branch === "master";
  if (defaultBranch && !link.root) return base;
  return `${base}/tree/${link.branch}${link.root ? `/${link.root}` : ""}`;
}

export function LinkRepoDialog({ session, initial, onLinked, onClose }: LinkRepoDialogProps) {
  const { t } = useTranslation();
  // One field only (#161): branch and subfolder come from a pasted ".../tree/<branch>/<folder>" link.
  const [url, setUrl] = useState(initial ? linkUrl(initial) : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const link = async () => {
    setBusy(true);
    setError(null);
    try {
      onLinked(await linkRepo(session, url));
    } catch (e) {
      setError(githubErrorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Modal title={t("xrpcode.repo.linkTitle", "GitHub repository")} onClose={onClose}>
      <Field label={t("xrpcode.repo.repositoryLink", "Repository link")}>
        <input className={inputClass} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/owner/repo" autoFocus />
        <span className="mt-1 block text-xs text-muted">
          {t("xrpcode.repo.linkFieldHint", "For a branch or a subfolder, paste its GitHub link (…/tree/<branch>/<folder>).")}
        </span>
      </Field>
      <p className="mb-3 text-xs text-muted">
        {t(
          "xrpcode.repo.linkHint",
          "Without the XRPVibe app, only public repositories work, and Sync only copies GitHub → robot. Your files that are not in the repo are never touched.",
        )}
      </p>
      <ErrorLine message={error} />
      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={onClose}>{t("xrpcode.coding.cancel", "Cancel")}</Button>
        <Button primary disabled={busy || !url.trim()} onClick={() => void link()}>
          {t("xrpcode.repo.link", "Link")}
        </Button>
      </div>
    </Modal>
  );
}

// ---- sync ---------------------------------------------------------------------------------------

export interface RepoSyncDialogProps {
  session: Session;
  link: RepoLink;
  onDone: (result: { written: number; deleted: number }) => void;
  onClose: () => void;
}

/** A collapsible list of paths. */
function PathList({ title, paths }: { title: string; paths: string[] }) {
  if (paths.length === 0) return null;
  return (
    <details className="mb-2 text-sm">
      <summary className="cursor-pointer">{title}</summary>
      <ul className="max-h-32 overflow-auto pl-4 font-mono text-xs">
        {paths.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
    </details>
  );
}

export function RepoSyncDialog({ session, link, onDone, onClose }: RepoSyncDialogProps) {
  const { t } = useTranslation();
  const [plan, setPlan] = useState<SyncPlan | null>(null);
  const [upToDate, setUpToDate] = useState(false);
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [result, setResult] = useState<{ written: number; deleted: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Step 1: work out what a Sync would change.
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const p = await planSync(session, link);
        if (!alive) return;
        if (p.writes.length === 0 && p.deletes.length === 0) {
          // Nothing to copy: only record the commit so the bar shows "Up to date".
          await writeRepoLink(session, { ...p.link, commit: p.head, files: p.files });
          if (alive) setUpToDate(true);
        } else setPlan(p);
      } catch (e) {
        if (alive) setError(githubErrorMessage(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, [session, link]);

  const name = `${link.owner}/${link.repo}`;

  const apply = async () => {
    if (!plan) return;
    setError(null);
    setProgress([0, plan.writes.length + plan.deletes.length]);
    try {
      const r = await applySync(session, plan, (done, total) => setProgress([done, total]));
      setResult(r);
      onDone(r);
    } catch (e) {
      setError(githubErrorMessage(e));
      setProgress(null);
    }
  };

  let body;
  if (result) {
    body = (
      <p>{t("xrpcode.repo.synced", "Synced: {{written}} updated, {{deleted}} removed.", { written: result.written, deleted: result.deleted })}</p>
    );
  } else if (upToDate) {
    body = <p>{t("xrpcode.repo.alreadyUpToDate", "Already up to date.")}</p>;
  } else if (progress) {
    body = (
      <div>
        <p className="mb-2 text-sm">{t("xrpcode.repo.writing", "Writing {{done}} of {{total}} files…", { done: progress[0], total: progress[1] })}</p>
        <progress className="w-full" value={progress[0]} max={Math.max(1, progress[1])} />
      </div>
    );
  } else if (plan) {
    body = (
      <div>
        <p className="mb-2 text-sm">
          {t("xrpcode.repo.summary", "Sync {{name}} ({{head}}): {{n}} files to update, {{m}} to remove", {
            name,
            head: plan.head.slice(0, 7),
            n: plan.writes.length,
            m: plan.deletes.length,
          })}
        </p>
        <PathList title={t("xrpcode.repo.toUpdate", "Files to update")} paths={plan.writes.map((w) => w.path)} />
        <PathList title={t("xrpcode.repo.toRemove", "Files to remove")} paths={plan.deletes} />
        {plan.skipped.length > 0 && (
          <ul className="mb-2 text-xs text-muted">
            {plan.skipped.map((s) => (
              <li key={s.path}>
                {s.reason === "system"
                  ? t("xrpcode.repo.skipSystem", "{{path}} is the boot launcher: put the boot program in start.py", { path: s.path.replace(/^\//, "") })
                  : t("xrpcode.repo.skipLarge", "{{path}} is too large (over 1 MB) and was skipped", { path: s.path.replace(/^\//, "") })}
              </li>
            ))}
          </ul>
        )}
        {plan.overwrites.length > 0 && (
          <div className="banner banner-warning mb-2 text-sm" data-testid="overwrite-warning">
            <p>{t("xrpcode.repo.overwrites", "These files were changed on the robot and will be overwritten:")}</p>
            <ul className="max-h-24 overflow-auto pl-4 font-mono text-xs">
              {plan.overwrites.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
            <p>{t("xrpcode.repo.overwritesHint", "To keep them, push them with the XRPVibe app first.")}</p>
          </div>
        )}
      </div>
    );
  } else if (!error) {
    body = <p className="text-sm text-muted">{t("xrpcode.repo.checking", "Checking…")}</p>;
  }

  const finished = result !== null || upToDate;
  return (
    <Modal title={t("xrpcode.repo.syncTitle", "Sync with GitHub")} onClose={onClose}>
      {body}
      <ErrorLine message={error} />
      <div className="mt-5 flex justify-end gap-2">
        {finished ? (
          <Button primary onClick={onClose}>
            {t("xrpcode.repo.close", "Close")}
          </Button>
        ) : (
          <>
            <Button onClick={onClose} disabled={progress !== null}>
              {t("xrpcode.coding.cancel", "Cancel")}
            </Button>
            <Button primary disabled={!plan || progress !== null} onClick={() => void apply()}>
              {plan && plan.overwrites.length > 0 ? t("xrpcode.repo.overwriteSync", "Overwrite and sync") : t("xrpcode.repo.sync", "Sync")}
            </Button>
          </>
        )}
      </div>
    </Modal>
  );
}

// ---- commit & push (app mode) ---------------------------------------------------------------------

export interface CommitPushDialogProps {
  robotId: string;
  /** Shown in the note: the linked folder (and its sync root). */
  folder: string;
  remote: string | null;
  onDone: () => void;
  onClose: () => void;
}

export function CommitPushDialog({ robotId, folder, remote, onDone, onClose }: CommitPushDialogProps) {
  const { t } = useTranslation();
  const [message, setMessage] = useState("Update from XRPCode");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const push = async () => {
    setBusy(true);
    setError(null);
    try {
      await workspaceClient.gitPush(robotId, message.trim());
      onDone();
    } catch (e) {
      // git's own output, verbatim (the app already trims it to the last 20 lines).
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Modal title={t("xrpcode.repo.pushTitle", "Commit & push")} onClose={onClose}>
      <Field label={t("xrpcode.repo.message", "Commit message")}>
        <input className={inputClass} value={message} maxLength={200} onChange={(e) => setMessage(e.target.value)} autoFocus />
      </Field>
      <p className="mb-3 text-xs text-muted">
        {t("xrpcode.repo.pushNote", "Commits every change in {{folder}} and pushes to {{remote}}", { folder, remote: remote ?? "origin" })}
      </p>
      {error && (
        <pre role="alert" className="banner banner-danger mb-2 max-h-40 overflow-auto whitespace-pre-wrap text-xs">
          {error}
        </pre>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={onClose}>{t("xrpcode.coding.cancel", "Cancel")}</Button>
        <Button primary disabled={busy || !message.trim()} onClick={() => void push()}>
          {t("xrpcode.repo.commitPush", "Commit & push")}
        </Button>
      </div>
    </Modal>
  );
}
