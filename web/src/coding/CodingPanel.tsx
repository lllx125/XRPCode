// The `/(slug)/code` subpage (specs/coding-panel.md -> "CodingPanel.tsx"): file tree,
// editor tabs (Python or Blockly), console, File / View menus, Run / Stop and, in the
// local app, the workspace sync toolbar.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { FolderGit2, Laptop, Play, Save, Square } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import type { FileStatus, WorkspaceInfo } from "@xrpcode/core";
import { useConnection, useLease } from "@/connection/react";
import { PowerDialogs } from "@/robot-setup/PowerDialogs";
import { useTranslation } from "@/site/i18n";
import type { CurrentRobot } from "@/site/RobotContext";
import { subpageHref } from "@/site/routes";
import { pluginManagerFor } from "./blockly/plugins";
import { pythonOnly } from "./blockly/setup";
import { BackupDialog, RestoreDialog } from "./dialogs/BackupDialogs";
import { LinkFolderDialog } from "./dialogs/LinkFolderDialog";
import { SyncDialog } from "./dialogs/SyncDialog";
import { DriversDialog } from "./dialogs/DriversDialog";
import { ConfirmDialog, NewFileDialog, SaveAsDialog, UploadFilesDialog, ViewPythonDialog } from "./dialogs/FileDialogs";
import { deleteDraft, isDraftStale, loadDraft, saveDraft } from "./drafts";
import { EditorTabs } from "./EditorTabs";
import { encodeText, exportToComputer, exists, loadFile } from "./file-ops";
import { fileSourceFor, baseName } from "./file-source";
import { FileTree } from "./FileTree";
import { runFile, saveTab, type PanelContext, type RunUi } from "./run";
import { Splitter, useStoredSize } from "./Splitter";
import { ensureConsoleSubscription, languageForPath, useCodingStore, type Tab } from "./store";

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

type Dialog =
  | { kind: "newFile" | "upload" | "drivers" | "backup" | "restore" | "saveAs" | "viewPython" }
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
  const tabs = slice?.tabs ?? NO_TABS;
  const activePath = slice?.activePath ?? null;
  const active = tabs.find((x) => x.path === activePath) ?? null;
  const store = useCodingStore.getState;

  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [menu, setMenu] = useState<"file" | "view" | null>(null);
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

  // Plugins: once after connect.
  useEffect(() => {
    if (!session || readOnly) return;
    void session.info().then((info) => pluginManagerFor(session).check(session, info)).catch(() => undefined);
  }, [session, readOnly]);

  // Run state follows the session (XPP-independent): poll via onClose-free API `running`.
  useEffect(() => {
    setRunning(!!session?.running);
  }, [session]);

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

  const needTab = (fn: () => void) => (active ? fn() : setNotice("no-activetab"));
  const save = () => !readOnly && ctx && active && void guarded(() => saveTab(ctx, active.path));
  const run = () => {
    if (!ctx || readOnly) return;
    setRunning(true);
    void guarded(() => runFile(ctx, activePath)).finally(() => {
      setRunning(false);
      setRefreshKey((k) => k + 1); // programs may write files
    });
  };
  const stop = () => session && !readOnly && void guarded(() => session.stop());
  const closeMenuThen = (fn: () => void) => () => (setMenu(null), fn());
  const incFont = () => store().setFontSize(store().fontSize + 1);
  const decFont = () => store().setFontSize(store().fontSize - 1);

  const convertToPython = () =>
    needTab(() => {
      if (readOnly || !ctx || !active || active.kind !== "blocks") return;
      const dst = active.path.replace(/\.blocks$/, ".py");
      void guarded(async () => {
        await ctx.source.write(dst, encodeText(pythonOnly(active.text)));
        await openPath(dst);
        setRefreshKey((k) => k + 1);
      });
    });

  // Conflict resolution targets the first conflicting path.
  const conflictPath = dialog?.kind === "conflict" ? dialog.paths[0] : null;
  const conflictText = conflictPath ? tabs.find((x) => x.path === conflictPath)?.text ?? "" : "";

  if (!source || !ctx) {
    return <p className="p-6 text-sm text-muted">{t("xrpcode.coding.connectToSee", "Connect to see the robot's files.")}</p>;
  }

  const menuItem = (label: string, fn: () => void, disabled = false) => (
    <li key={label}>
      <button role="menuitem" disabled={disabled} title={disabled ? roTitle : undefined} className="w-full whitespace-nowrap px-3 py-1.5 text-left hover:bg-brand-soft hover:text-brand disabled:opacity-40" onClick={closeMenuThen(fn)}>
        {label}
      </button>
    </li>
  );
  const dropdown = (id: "file" | "view", label: string, items: ReactNode) => (
    <div className="relative">
      <button className="btn btn-ghost btn-sm" aria-haspopup="menu" aria-expanded={menu === id} onClick={() => setMenu(menu === id ? null : id)}>
        {label}
      </button>
      {menu === id && (
        <ul role="menu" className="card absolute left-0 top-full z-30 mt-1 min-w-44 py-1 text-sm shadow-lg">
          {items}
        </ul>
      )}
    </div>
  );

  return (
    <div className="flex h-full flex-col bg-bg text-sm text-fg">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-1 border-b border-line bg-surface px-2 py-1.5">
        {dropdown(
          "file",
          t("xrpcode.coding.file", "File"),
          <>
            {menuItem(t("xrpcode.coding.newFile", "New File") + "…", () => setDialog({ kind: "newFile" }), readOnly)}
            {menuItem(t("xrpcode.coding.uploadFiles", "Upload Files") + "…", () => setDialog({ kind: "upload" }), readOnly)}
            {menuItem(t("xrpcode.coding.exportToPc", "Export to PC"), () => needTab(() => void guarded(() => exportToComputer(source, [active!.path], { slug }))))}
            {menuItem(t("xrpcode.coding.save", "Save"), () => needTab(save), readOnly)}
            {menuItem(t("xrpcode.coding.saveAs", "Save As") + "…", () => needTab(() => setDialog({ kind: "saveAs" })), readOnly)}
            {menuItem(t("xrpcode.coding.drivers", "Drivers") + "…", () => setDialog({ kind: "drivers" }), readOnly)}
            {menuItem(t("xrpcode.coding.backup", "Back up to ZIP") + "…", () => setDialog({ kind: "backup" }), readOnly)}
            {menuItem(t("xrpcode.coding.restore", "Restore from ZIP") + "…", () => setDialog({ kind: "restore" }), readOnly)}
          </>,
        )}
        {dropdown(
          "view",
          t("xrpcode.coding.view", "View"),
          <>
            {menuItem(t("xrpcode.coding.viewPython", "View Python"), () => needTab(() => active!.kind === "blocks" && setDialog({ kind: "viewPython" })))}
            {menuItem(t("xrpcode.coding.convertToPython", "Convert to Python"), convertToPython, readOnly)}
            {menuItem(t("xrpcode.coding.increaseFont", "Increase Font"), incFont)}
            {menuItem(t("xrpcode.coding.decreaseFont", "Decrease Font"), decFont)}
          </>,
        )}
        <span className="mx-1 h-5 w-px bg-line" aria-hidden />
        <button className="btn btn-secondary btn-sm" onClick={save} disabled={readOnly} title={roTitle ?? "Ctrl+S"}>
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
            <button className="btn btn-secondary btn-sm" onClick={() => void guarded(() => workspaceClient.openFolder(robotId))}>
              {t("xrpcode.coding.openFolder", "Open folder")}
            </button>
            <span className="ml-2 text-xs text-muted" data-testid="sync-summary">
              {t("xrpcode.coding.syncSummary", "{{up}} to upload · {{down}} to pull · {{c}} conflicts", { up: summary.toUpload, down: summary.toPull, c: summary.conflicts })}
            </span>
          </>
        )}
      </div>
      {notice && (
        <div role="alert" className="banner banner-warning flex items-center justify-between rounded-none">
          <span>{noticeText(notice, t)}</span>
          <button className="icon-btn" onClick={() => setNotice(null)} aria-label={t("xrpcode.coding.close", "Close")}>
            ×
          </button>
        </div>
      )}

      {/* Body: tree | (tabs + editor / console) */}
      <div className={"flex min-h-0 flex-1 " + (readOnly ? "opacity-90" : "")}>
        <aside className="shrink-0 overflow-auto bg-surface" style={{ width: clamp(treeWidth, TREE_MIN_PX, TREE_MAX_PX) }}>
          <FileTree
            source={source}
            statuses={appMode ? statuses : undefined}
            slug={slug}
            refreshKey={refreshKey}
            session={session}
            readOnly={readOnly}
            onOpen={(p) => void guarded(() => openPath(p))}
            onRenamed={(o, n) => store().renameTab(robotKey, o, n)}
            onDeleted={(p) => tabs.filter((x) => x.path === p || x.path.startsWith(p + "/")).forEach((x) => store().closeTab(robotKey, x.path))}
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
          <EditorTabs tabs={tabs} activePath={activePath} onSelect={(p) => store().setActive(robotKey, p)} onClose={(p) => store().closeTab(robotKey, p)} />
          <div className="min-h-0 flex-1">
            <Suspense fallback={<p className="p-2 text-muted">{t("xrpcode.coding.loading", "Loading editor…")}</p>}>
              {active?.kind === "blocks" ? (
                <div className={"h-full " + (readOnly ? "opacity-60" : "")} inert={readOnly}>
                  <BlocklyEditor key={active.path} path={active.path} robotKey={robotKey} text={active.text} fontSize={fontSize} onChange={(text) => store().setText(robotKey, active.path, text)} />
                </div>
              ) : active?.kind === "binary" ? (
                <p className="p-4 text-muted">{active.note}</p>
              ) : active ? (
                <PythonEditor key={active.path} path={active.path} text={active.text} language={languageForPath(active.path)} fontSize={fontSize} readOnly={readOnly} onSave={save} onRun={run} onChange={(text) => store().setText(robotKey, active.path, text)} />
              ) : (
                <p className="p-4 text-muted">{t("xrpcode.coding.noTab", "Open a file from the tree, or create one with File > New File.")}</p>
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
      {dialog?.kind === "newFile" && <NewFileDialog source={source} folder="/" onCreated={(p) => (setRefreshKey((k) => k + 1), void guarded(() => openPath(p)))} onClose={() => setDialog(null)} />}
      {dialog?.kind === "upload" && <UploadFilesDialog source={source} folder="/" onDone={() => setRefreshKey((k) => k + 1)} onClose={() => setDialog(null)} />}
      {dialog?.kind === "saveAs" && active && <SaveAsDialog source={source} robotKey={robotKey} tab={active} onClose={() => (setDialog(null), setRefreshKey((k) => k + 1))} />}
      {dialog?.kind === "viewPython" && active && <ViewPythonDialog python={pythonOnly(active.text)} onClose={() => setDialog(null)} />}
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
