// The `/(slug)/code` subpage (specs/coding-panel.md -> "CodingPanel.tsx"): file tree,
// editor tabs (Python, Blockly or Markdown with a preview), console, Save / Run / Stop and,
// in the local app, the workspace sync toolbar. Files are managed in the tree's right-click menu (#159).
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FolderGit2, Laptop, Play, Save, Square } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import type { FileStatus, WorkspaceInfo } from "@xrpcode/core";
import { useConnection, useLease } from "@/connection/react";
import { PowerDialogs } from "@/robot-setup/PowerDialogs";
import { useTranslation } from "@/site/i18n";
import type { CurrentRobot } from "@/site/RobotContext";
import { subpageHref } from "@/site/routes";
import { ensureStartLauncher } from "@/xrp-local/launcher";
import { pluginManagerFor } from "./blockly/plugins";
import { BackupDialog, RestoreDialog } from "./dialogs/BackupDialogs";
import { LinkFolderDialog } from "./dialogs/LinkFolderDialog";
import { SyncDialog } from "./dialogs/SyncDialog";
import { DriversDialog } from "./dialogs/DriversDialog";
import { ConfirmDialog } from "./dialogs/FileDialogs";
import { deleteDraft, isDraftStale, loadDraft, saveDraft } from "./drafts";
import { EditorTabs } from "./EditorTabs";
import { exists, loadFile } from "./file-ops";
import { fileSourceFor, baseName } from "./file-source";
import { FileTree } from "./FileTree";
import { MarkdownPreview } from "./MarkdownPreview";
import { runFile, saveTab, type PanelContext, type RunUi } from "./run";
import { Splitter, useStoredSize } from "./Splitter";
import { StartNotice } from "./StartNotice";
import { RepoBar } from "./repo/RepoBar";
import { DEFAULT_FONT_SIZE, ensureConsoleSubscription, languageForPath, useCodingStore, type Tab } from "./store";

/** Stable empty list, so effects that depend on `tabs` do not re-run on every render. */
const NO_TABS: Tab[] = [];
import { workspaceClient } from "./workspace-client";

// The editors are heavy (Monaco, Blockly): load them only when a tab needs them.
const PythonEditor = lazy(() => import("./PythonEditor"));
const BlocklyEditor = lazy(() => import("./BlocklyEditor"));
// The conflict dialog shows a Monaco diff editor, so it is lazy for the same reason
// (and so Monaco is never imported while React Router renders the SPA shell in Node).
// xterm.js is CommonJS and browser-only: the console is lazy too.
const Console = lazy(() => import("./Console").then((m) => ({ default: m.Console })));
const ConflictDialog = lazy(() => import("./ConflictDialog").then((m) => ({ default: m.ConflictDialog })));

/** Draft autosave delay. */
const DRAFT_DEBOUNCE_MS = 500;
const PHONE_QUERY = "(max-width: 767px)";

/** File tree width limits and default (px); see specs/coding-panel.md -> Layout. */
export const TREE_MIN_PX = 160;
export const TREE_MAX_PX = 600;
const TREE_DEFAULT_PX = 240;
/** Smallest console height (px); the largest is 80% of the panel body (CSS max-height). */
export const CONSOLE_MIN_PX = 80;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Markdown preview width: fraction of the editor area, default 50%, limits 20-80%. */
const MD_WIDTH_KEY = "xrpcode.coding.mdPreviewWidth";
const MD_MIN = 0.2;
const MD_MAX = 0.8;
const MD_RENDER_DELAY_MS = 150;
function readMdFraction(): number {
  try {
    const v = Number(localStorage.getItem(MD_WIDTH_KEY));
    if (Number.isFinite(v) && v > 0) return clamp(v, MD_MIN, MD_MAX);
  } catch {
    /* storage blocked */
  }
  return 0.5;
}

type Dialog =
  | { kind: "drivers" | "backup" | "restore" }
  | { kind: "conflict"; paths: string[] }
  | { kind: "linkFolder" }
  | { kind: "sync"; first: boolean }
  | { kind: "draft"; path: string; draftText: string; fileText: string };

function usePhone(): boolean {
  const [phone, setPhone] = useState(() => !!window.matchMedia?.(PHONE_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(PHONE_QUERY);
    if (!mq) return;
    const on = () => setPhone(mq.matches);
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  return phone;
}


/** Robot sessions already checked by `ensureStartLauncher` (#156): once per session. */
const launcherChecked = new WeakSet<object>();

export function CodingPanel({ robot }: { robot: CurrentRobot }) {
  const { t } = useTranslation();
  const phone = usePhone();
  if (phone) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <Laptop aria-hidden size={64} strokeWidth={1.5} className="text-brand" />
        <h2 className="text-lg font-semibold">{t("xrpcode.coding.phoneTitle", "Code on your laptop")}</h2>
        <p className="max-w-xs text-sm text-muted">{t("xrpcode.coding.phone", "Coding is done on a laptop. On a phone, use the Control page to drive and run programs.")}</p>
        <Link className="btn btn-primary" to={subpageHref(robot.slug, "control")}>
          {t("xrpcode.coding.openControl", "Open Control")}
        </Link>
      </div>
    );
  }
  return <Desktop robot={robot} />;
}

function Desktop({ robot }: { robot: CurrentRobot }) {
  const { t } = useTranslation();
  const { mode } = useConnection();
  const appMode = mode === "app";
  const { session, robotId, slug } = robot;
  // #131: another device controls the robot, so nothing here may change or talk to it.
  const { readOnly } = useLease(robotId);
  const roTitle = readOnly ? t("xrpcode.readOnly.title", "Read only: controlled by another device") : undefined;
  const robotKey = robotId ?? slug;
  const source = useMemo(() => fileSourceFor(mode, { robotId, session }), [mode, robotId, session]);

  const slice = useCodingStore((s) => s.robots[robotKey]);
  const fontSize = useCodingStore((s) => s.fontSize);
  const markdownPreview = useCodingStore((s) => s.markdownPreview);
  const tabs = slice?.tabs ?? NO_TABS;
  const activePath = slice?.activePath ?? null;
  const active = tabs.find((x) => x.path === activePath) ?? null;
  const store = useCodingStore.getState;

  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [statuses, setStatuses] = useState<Map<string, FileStatus>>(new Map());
  const [info, setInfo] = useState<WorkspaceInfo | null>(null);
  const [running, setRunning] = useState(!!session?.running);
  const powerResolve = useRef<((ok: boolean) => void) | null>(null);
  const [power, setPower] = useState<"switch_off" | "battery_low" | null>(null);
  const [params, setParams] = useSearchParams();

  // Pane sizes (px), dragged with the splitters and remembered across visits.
  const [treeWidth, setTreeWidth] = useStoredSize("xrpcode.coding.treeWidth", () => TREE_DEFAULT_PX);
  const [consoleHeight, setConsoleHeight] = useStoredSize("xrpcode.coding.consoleHeight", () => Math.round(window.innerHeight * 0.3));
  // Markdown preview width as a fraction of the editor area (#159).
  const [mdFraction, setMdFractionState] = useState(readMdFraction);
  const setMdFraction = (f: number) => {
    const v = clamp(f, MD_MIN, MD_MAX);
    setMdFractionState(v);
    try {
      localStorage.setItem(MD_WIDTH_KEY, String(v));
    } catch {
      /* storage blocked: not remembered */
    }
  };
  const dragStart = useRef(0); // pane size when the current drag started
  const editorArea = useRef<HTMLElement>(null); // the column holding tabs, editor and console
  /**
   * Largest console height: 80% of the editor column (same limit as the CSS max-height).
   * A column without a measured height (not laid out yet) falls back to the window height.
   */
  const consoleMax = () => Math.max(CONSOLE_MIN_PX, (editorArea.current?.clientHeight || window.innerHeight) * 0.8);
  /** The console height actually shown (the stored value may be outside the limits). */
  const consoleShown = () => clamp(consoleHeight, CONSOLE_MIN_PX, consoleMax());

  const ui: RunUi = useMemo(
    () => ({
      alert: setNotice,
      confirmPower: (state) =>
        new Promise<boolean>((resolve) => {
          powerResolve.current = resolve;
          setPower(state);
        }),
      conflict: (paths) => setDialog({ kind: "conflict", paths }),
    }),
    [],
  );
  const ctx: PanelContext | null = source ? { robotKey, mode: appMode ? "app" : "browser", robotId, session, source, ui } : null;
  // Keep the latest context for handlers registered once (event subscriptions).
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;

  const guarded = useCallback(async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
  }, []);

  // ---- session-driven effects ------------------------------------------------------------

  useEffect(() => {
    ensureConsoleSubscription(robotKey, session);
  }, [robotKey, session]);

  // Plugins once after connect, then (#156) make the robot boot its start file. The launcher check
  // runs once per robot session, only as controller and never while a program runs (it reads /main.py).
  const [startMessage, setStartMessage] = useState<string | null>(null);
  useEffect(() => {
    if (!session || readOnly) return;
    let cancelled = false;
    void (async () => {
      try {
        await pluginManagerFor(session).check(session, await session.info());
      } catch {
        // Plugin problems never block the panel.
      }
      if (cancelled || launcherChecked.has(session) || session.running) return;
      launcherChecked.add(session);
      try {
        const result = await ensureStartLauncher(session);
        if (cancelled || !result.changed) return;
        setRefreshKey((k) => k + 1);
        if (result.message) setStartMessage(result.message);
      } catch (e) {
        console.warn("ensureStartLauncher failed", e);
        launcherChecked.delete(session); // retry on the next session/mount
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session, readOnly]);

  // Run state follows the session. `run` below handles its own runs; the timer notices the end
  // of a run this mount did not start (started before leaving the Code tab, #198).
  const ownRun = useRef(false);
  useEffect(() => {
    setRunning(!!session?.running);
  }, [session]);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      if (ownRun.current || session?.running) return;
      setRunning(false);
      setRefreshKey((k) => k + 1);
    }, 500);
    return () => clearInterval(timer);
  }, [running, session]);

  // ---- app mode: sync statuses -------------------------------------------------------------

  const loadStatuses = useCallback(
    async (rescan = false) => {
      if (!appMode || !robotId) return;
      const files = await workspaceClient.status(robotId, rescan);
      setStatuses(new Map(files.map((f) => [f.path.startsWith("/") ? f.path : "/" + f.path, f])));
    },
    [appMode, robotId],
  );
  useEffect(() => {
    if (!appMode || !robotId) return;
    void loadStatuses().catch(() => undefined);
    void workspaceClient.info(robotId).then(setInfo, () => undefined);
    return workspaceClient.subscribe(robotId, (e) => {
      if (e.type === "linked") onLinked(e.info);
      else if (e.type === "status") setStatuses(new Map(e.files.map((f) => [f.path.startsWith("/") ? f.path : "/" + f.path, f])));
      else {
        // An agent changed files on disk: refresh the tree and reload clean tabs.
        setRefreshKey((k) => k + 1);
        for (const p of e.paths) {
          const abs = p.startsWith("/") ? p : "/" + p;
          const tab = store().robots[robotKey]?.tabs.find((x) => x.path === abs);
          if (tab && !tab.dirty && ctxRef.current) {
            void loadFile(ctxRef.current.source, abs).then((f) => store().reloadTab(robotKey, abs, f.text));
          }
        }
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onLinked only uses stable setters and refs
  }, [appMode, robotId, robotKey, loadStatuses, store]);

  /**
   * The robot now points at another folder (this client linked it, or another window did):
   * open tabs may not exist there, so close them all, refresh the tree and the statuses.
   */
  function onLinked(next: WorkspaceInfo) {
    setInfo(next);
    for (const tab of store().robots[robotKey]?.tabs ?? []) store().closeTab(robotKey, tab.path);
    setRefreshKey((k) => k + 1);
    void loadStatuses().catch(() => undefined);
  }

  const summary = useMemo(() => {
    const all = [...statuses.values()];
    return {
      toUpload: all.filter((f) => f.state === "local_changed" || f.state === "local_only").length,
      toPull: all.filter((f) => f.state === "robot_changed" || f.state === "robot_only").length,
      conflicts: all.filter((f) => f.state === "conflict").length,
    };
  }, [statuses]);

  // ---- opening files, drafts ---------------------------------------------------------------

  const openPath = useCallback(
    async (path: string) => {
      const c = ctxRef.current;
      if (!c) return;
      if (readOnlyRef.current && !appMode) return; // reading a robot file talks to the robot
      if (store().robots[robotKey]?.tabs.some((x) => x.path === path)) return store().setActive(robotKey, path);
      const file = await loadFile(c.source, path);
      store().openFile(robotKey, { path, ...file });
      // A saved draft of unsaved edits: restore silently when it was made from this very content.
      const draft = await loadDraft(robotKey, path).catch(() => null);
      if (!draft || file.kind === "binary") return;
      if (draft.text === file.text) return void deleteDraft(robotKey, path);
      if (isDraftStale(draft, file.text)) setDialog({ kind: "draft", path, draftText: draft.text, fileText: file.text });
      else store().setText(robotKey, path, draft.text);
    },
    [robotKey, store, appMode],
  );

  // `?open=<path>`: open that file (an empty tab if it does not exist yet), then drop the parameter.
  useEffect(() => {
    const wanted = params.get("open");
    if (!wanted || !source) return;
    const path = wanted.startsWith("/") ? wanted : "/" + wanted;
    void (async () => {
      if (await exists(source, path)) await openPath(path);
      else store().openFile(robotKey, { path, text: "", kind: path.endsWith(".blocks") ? "blocks" : "python" });
      setParams((p) => (p.delete("open"), p), { replace: true });
    })().catch((e) => setNotice(String(e.message ?? e)));
  }, [params, source, openPath, robotKey, setParams, store]);

  // Unsaved edits are kept as drafts (debounced), so a closed browser tab loses nothing.
  useEffect(() => {
    const timer = setTimeout(() => {
      for (const tab of tabs) {
        if (tab.dirty && tab.kind !== "binary") void saveDraft(robotKey, tab.path, tab.text, tab.savedText).catch(() => undefined);
        else void deleteDraft(robotKey, tab.path).catch(() => undefined);
      }
    }, DRAFT_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [tabs, robotKey]);

  // ---- actions -------------------------------------------------------------------------------

  const save = () => !readOnly && ctx && active && void guarded(() => saveTab(ctx, active.path));
  const run = () => {
    if (!ctx || readOnly) return;
    ownRun.current = true;
    setRunning(true);
    void guarded(() => runFile(ctx, activePath)).finally(() => {
      ownRun.current = false;
      setRunning(false);
      setRefreshKey((k) => k + 1); // programs may write files
    });
  };
  const stop = () => session && !readOnly && void guarded(() => session.stop());

  /** Ctrl/Cmd `=` / `+` / `-` / `0` change the font size anywhere in the panel (#159). */
  const onFontKey = (e: React.KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.defaultPrevented) return;
    const size = store().fontSize;
    if (e.key === "=" || e.key === "+") store().setFontSize(size + 1);
    else if (e.key === "-") store().setFontSize(size - 1);
    else if (e.key === "0") store().setFontSize(DEFAULT_FONT_SIZE);
    else return;
    e.preventDefault(); // the browser would zoom the page otherwise
  };

  // Ctrl/Cmd+S saves and F5 runs (or stops) from anywhere on the Code page (#161): the tree, Blockly,
  // the console. Monaco handles its own copies and marks the event handled (defaultPrevented).
  const shortcutsRef = useRef({ save, run, stop, running });
  shortcutsRef.current = { save, run, stop, running };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const { save: doSave, run: doRun, stop: doStop, running: isRunning } = shortcutsRef.current;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault(); // never the browser's "Save page" dialog
        doSave();
      } else if (e.key === "F5" && !e.ctrlKey && !e.metaKey) {
        e.preventDefault(); // never a page reload
        if (isRunning) doStop();
        else doRun();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The markdown preview follows the live text, re-rendered at most every 150 ms.
  const isMarkdown = active?.kind === "text" && languageForPath(active.path) === "markdown";
  const [previewText, setPreviewText] = useState("");
  const liveText = isMarkdown ? active.text : "";
  useEffect(() => {
    const timer = setTimeout(() => setPreviewText(liveText), MD_RENDER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [liveText]);

  // Conflict resolution targets the first conflicting path.
  const conflictPath = dialog?.kind === "conflict" ? dialog.paths[0] : null;
  const conflictText = conflictPath ? tabs.find((x) => x.path === conflictPath)?.text ?? "" : "";

  if (!source || !ctx) {
    return <p className="p-6 text-sm text-muted">{t("xrpcode.coding.connectToSee", "Connect to see the robot's files.")}</p>;
  }

  return (
    <div className="flex h-full flex-col bg-bg text-sm text-fg" onKeyDown={onFontKey}>
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-1 border-b border-line bg-surface px-2 py-1.5">
        {/* Repo mode (#157): GitHub link chip, Sync, and in app mode Open folder. */}
        <RepoBar robot={robot} readOnly={readOnly} appMode={appMode} robotId={robotId} onSynced={onRepoSynced} />
        {appMode && robotId && (
          <>
            <span className="mx-1 h-5 w-px bg-line" aria-hidden />
            {info && (
              <button
                className="btn btn-secondary btn-sm"
                title={info.path}
                data-testid="folder-chip"
                onClick={() => setDialog({ kind: "linkFolder" })}
              >
                <FolderGit2 size={14} aria-hidden />
                {baseName(info.path) || info.path}
                {info.syncRoot !== "." && `/${info.syncRoot}`}
                {info.sharedWith.length > 0 && (
                  <span className="text-xs text-muted">
                    {t("xrpcode.coding.sharedWith", "shared with {{n}} other robots", { n: info.sharedWith.length })}
                  </span>
                )}
              </button>
            )}
            <button className="btn btn-secondary btn-sm" disabled={readOnly} title={roTitle} onClick={() => void guarded(async () => (await workspaceClient.upload(robotId), loadStatuses(true)))}>
              {t("xrpcode.coding.uploadAll", "Upload all")}
            </button>
            <button className="btn btn-secondary btn-sm" disabled={readOnly} title={roTitle} onClick={() => void guarded(async () => (await workspaceClient.pull(robotId), setRefreshKey((k) => k + 1), loadStatuses(true)))}>
              {t("xrpcode.coding.pull", "Pull")}
            </button>
            <button className="btn btn-secondary btn-sm" onClick={() => setDialog({ kind: "sync", first: false })}>
              {t("xrpcode.coding.sync", "Sync…")}
            </button>
            <span className="ml-2 text-xs text-muted" data-testid="sync-summary">
              {t("xrpcode.coding.syncSummary", "{{up}} to upload · {{down}} to pull · {{c}} conflicts", { up: summary.toUpload, down: summary.toPull, c: summary.conflicts })}
            </span>
          </>
        )}
        {/* Save and Run sit on the right; Run is always last (#161). */}
        <div className="ml-auto flex items-center gap-1">
          <button className="btn btn-secondary btn-sm" onClick={save} disabled={readOnly} title={roTitle ?? (appMode ? t("xrpcode.coding.saveTitleApp", "Save this file (Ctrl+S); it is uploaded when the robot is connected") : t("xrpcode.coding.saveTitle", "Save this file to the robot (Ctrl+S)"))}>
            <Save size={14} aria-hidden />
            {t("xrpcode.coding.save", "Save")}
          </button>
          {running ? (
            <button className="btn btn-danger btn-sm" onClick={stop} disabled={readOnly} title={roTitle}>
              <Square size={14} aria-hidden />
              {t("xrpcode.coding.stop", "Stop")}
            </button>
          ) : (
            <button className="btn btn-primary btn-sm" disabled={!session || readOnly} title={roTitle ?? (session ? "F5" : t("xrpcode.coding.connectToRun", "Connect the robot to run"))} onClick={run}>
              <Play size={14} aria-hidden />
              {t("xrpcode.coding.run", "Run")}
            </button>
          )}
        </div>
      </div>
      {notice && (
        <div role="alert" className="banner banner-warning flex items-center justify-between rounded-none">
          <span>{noticeText(notice, t)}</span>
          <button className="icon-btn" onClick={() => setNotice(null)} aria-label={t("xrpcode.coding.close", "Close")}>
            ×
          </button>
        </div>
      )}

      {startMessage && <StartNotice message={startMessage} onDismiss={() => setStartMessage(null)} />}

      {/* Body: tree | (tabs + editor / console) */}
      <div className={"flex min-h-0 flex-1 " + (readOnly ? "opacity-90" : "")}>
        <aside className="shrink-0 overflow-auto bg-surface" style={{ width: clamp(treeWidth, TREE_MIN_PX, TREE_MAX_PX) }}>
          <FileTree
            source={source}
            robotKey={robotKey}
            statuses={appMode ? statuses : undefined}
            slug={slug}
            refreshKey={refreshKey}
            session={session}
            readOnly={readOnly}
            running={running}
            onOpen={(p) => void guarded(() => openPath(p))}
            onRenamed={(o, n) => store().renameTab(robotKey, o, n)}
            onDeleted={(p) => tabs.filter((x) => x.path === p || x.path.startsWith(p + "/")).forEach((x) => store().closeTab(robotKey, x.path))}
            onDrivers={() => setDialog({ kind: "drivers" })}
            onBackup={() => setDialog({ kind: "backup" })}
            onRestore={() => setDialog({ kind: "restore" })}
            onUploadOne={appMode && robotId && session && !readOnly ? (p) => void guarded(async () => (await workspaceClient.upload(robotId, [p]), loadStatuses(true))) : undefined}
            onPullOne={appMode && robotId && session && !readOnly ? (p) => void guarded(async () => (await workspaceClient.pull(robotId, [p]), await reloadFromSource(p), loadStatuses(true))) : undefined}
          />
        </aside>
        <Splitter
          orientation="vertical"
          label={t("xrpcode.coding.resizeTree", "Resize file tree")}
          onStart={() => (dragStart.current = clamp(treeWidth, TREE_MIN_PX, TREE_MAX_PX))}
          onDrag={(d) => setTreeWidth(clamp(dragStart.current + d, TREE_MIN_PX, TREE_MAX_PX))}
        />
        <main ref={editorArea} className="flex min-w-0 flex-1 flex-col bg-bg">
          <EditorTabs
            tabs={tabs}
            activePath={activePath}
            onSelect={(p) => store().setActive(robotKey, p)}
            onClose={(p) => store().closeTab(robotKey, p)}
            markdownPreview={markdownPreview}
            onToggleMarkdownPreview={() => store().setMarkdownPreview(!markdownPreview)}
          />
          <div className="min-h-0 flex-1">
            <Suspense fallback={<p className="p-2 text-muted">{t("xrpcode.coding.loading", "Loading editor…")}</p>}>
              {active?.kind === "blocks" ? (
                <div className={"h-full " + (readOnly ? "opacity-60" : "")} inert={readOnly}>
                  <BlocklyEditor key={active.path} path={active.path} robotKey={robotKey} text={active.text} fontSize={fontSize} onChange={(text) => store().setText(robotKey, active.path, text)} />
                </div>
              ) : active?.kind === "binary" ? (
                <p className="p-4 text-muted">{active.note}</p>
              ) : active ? (
                <div className="flex h-full">
                  <div className="min-w-0 flex-1">
                    <PythonEditor key={active.path} path={active.path} text={active.text} language={languageForPath(active.path)} fontSize={fontSize} readOnly={readOnly} onSave={save} onRun={run} onChange={(text) => store().setText(robotKey, active.path, text)} />
                  </div>
                  {isMarkdown && markdownPreview && (
                    <>
                      <Splitter
                        orientation="vertical"
                        label={t("xrpcode.coding.resizePreview", "Resize preview")}
                        onStart={() => (dragStart.current = mdFraction)}
                        // The preview is on the right: dragging left makes it wider.
                        onDrag={(d) => setMdFraction(dragStart.current - d / Math.max(1, editorArea.current?.clientWidth ?? 1))}
                      />
                      <div className="min-w-0 shrink-0 bg-bg" style={{ width: `${mdFraction * 100}%` }}>
                        <MarkdownPreview text={previewText} fontSize={fontSize} />
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <p className="p-4 text-muted">{t("xrpcode.coding.noTab", "Open a file from the file list. Right-click the list to create one.")}</p>
              )}
            </Suspense>
          </div>
          <Splitter
            orientation="horizontal"
            label={t("xrpcode.coding.resizeConsole", "Resize console")}
            onStart={() => (dragStart.current = consoleShown())}
            // The splitter sits above the console: dragging down makes the console smaller.
            onDrag={(d) => setConsoleHeight(clamp(dragStart.current - d, CONSOLE_MIN_PX, consoleMax()))}
          />
          <div className="shrink-0 overflow-hidden" style={{ height: consoleHeight, minHeight: CONSOLE_MIN_PX, maxHeight: "80%" }}>
            <Suspense fallback={null}><Console robotKey={robotKey} session={session} readOnly={readOnly} /></Suspense>
          </div>
        </main>
      </div>

      {/* Dialogs */}
      {dialog?.kind === "drivers" && <DriversDialog session={session} onInstalled={() => (setRefreshKey((k) => k + 1), appMode && robotId && void workspaceClient.pull(robotId))} onClose={() => setDialog(null)} />}
      {dialog?.kind === "backup" && (
        <BackupDialog
          source={source}
          slug={slug}
          robotChanges={summary.toPull}
          onPullFirst={appMode && robotId ? async () => void (await workspaceClient.pull(robotId), await loadStatuses(true)) : undefined}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "restore" && (
        <RestoreDialog
          source={source}
          onDone={async () => {
            setRefreshKey((k) => k + 1);
            if (appMode && robotId && session) await workspaceClient.upload(robotId); // App mode: Upload all
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "conflict" && session && conflictPath && (
        <Suspense fallback={null}>
        <ConflictDialog
          path={conflictPath}
          localText={conflictText}
          session={session}
          onKeepMine={async () => void (await workspaceClient.upload(robotId!, [conflictPath], true), await loadStatuses(true))}
          onUseRobot={async () => {
            await workspaceClient.pull(robotId!, [conflictPath]);
            await reloadFromSource(conflictPath);
            await loadStatuses(true);
          }}
          onClose={() => setDialog(null)}
        />
        </Suspense>
      )}
      {dialog?.kind === "linkFolder" && robotId && (
        <LinkFolderDialog
          robotId={robotId}
          slug={slug}
          info={info}
          onLinked={(next) => {
            onLinked(next);
            setDialog({ kind: "sync", first: true });
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "sync" && robotId && (
        <SyncDialog
          robotId={robotId}
          session={session}
          first={dialog.first}
          onChanged={() => {
            // Reload open tabs from the folder (pull may have changed them) and refresh the tree.
            setRefreshKey((k) => k + 1);
            for (const tab of store().robots[robotKey]?.tabs ?? []) if (!tab.dirty) void reloadFromSource(tab.path).catch(() => undefined);
            void loadStatuses().catch(() => undefined);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "draft" && (
        <ConfirmDialog
          title={t("xrpcode.coding.draftTitle", "Unsaved changes found")}
          confirm={t("xrpcode.coding.restoreDraft", "Restore my unsaved changes")}
          onConfirm={() => store().setText(robotKey, dialog.path, dialog.draftText)}
          onClose={() => {
            void deleteDraft(robotKey, dialog.path); // closing without restoring = Discard
            setDialog(null);
          }}
        >
          {t("xrpcode.coding.draftChanged", "{{name}} changed since you made these edits.", { name: baseName(dialog.path) })}
        </ConfirmDialog>
      )}
      {power && (
        <PowerDialogs
          state={power}
          onResult={(runAnyway: boolean) => {
            setPower(null);
            powerResolve.current?.(runAnyway);
          }}
        />
      )}
    </div>
  );

  /** Re-reads a file from the source into its open tab (after Pull / "Use robot version"). */
  /** After a repo Sync or Git pull (#157): refresh the tree and reload every open tab that has no unsaved edits. */
  function onRepoSynced() {
    setRefreshKey((k) => k + 1);
    for (const tab of store().robots[robotKey]?.tabs ?? []) if (!tab.dirty) void reloadFromSource(tab.path).catch(() => undefined);
    if (appMode && robotId) void loadStatuses(true);
  }

  async function reloadFromSource(path: string) {
    if (!store().robots[robotKey]?.tabs.some((x) => x.path === path)) return;
    const f = await loadFile(source!, path);
    store().reloadTab(robotKey, path, f.text);
    await deleteDraft(robotKey, path).catch(() => undefined);
  }
}

/** XRPWeb alert keys become readable messages. */
function noticeText(notice: string, t: (k: string, d: string) => string): string {
  switch (notice) {
    case "no-activetab":
      return t("xrpcode.coding.noActiveTab", "Open a file first.");
    case "no-editor-run":
      return t("xrpcode.coding.noEditorRun", "Open a Python or Blockly file to run it.");
    case "XRP-not-connected":
      return t("xrpcode.coding.notConnected", "The robot is not connected.");
    default:
      return notice;
  }
}

export default CodingPanel;
