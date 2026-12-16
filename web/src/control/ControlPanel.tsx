// The `/(slug)/control` subpage: the layout dropdown over the robot's panels (`/panels/*.json`),
// the built-in default gamepad, or nothing; shows the selected layout (see specs/control-panel.md).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Gamepad2, Keyboard, Maximize, Minimize, PanelTop, X } from "lucide-react";
import { useLease } from "@/connection/react";
import { useTranslation } from "@/site/i18n";
import { useImmersive } from "@/site/immersive";
import { useMediaQuery } from "@/site/media";
import { PHONE_QUERY } from "@/site/routes";
import type { CurrentRobot } from "@/site/RobotContext";
import { useControl } from "./ControlBridge";
import { DEFAULT_LAYOUT } from "./default-layout";
import { enterControlMode, exitControlMode } from "./device";
import { namedVar } from "./inputs";
import { buildKeyMap, describeKeys } from "./keyboard";
import { layoutNamedInputs, sliderRest, type PanelLayout } from "./layout";
import { LayoutPicker } from "./LayoutPicker";
import { PanelCanvas } from "./PanelCanvas";
import {
  cachedPanels, createPanel, getSelection, loadPanels, PanelExistsError, resolveSelection, setSelection,
  type PanelEntry, type Selection,
} from "./registry";

/** What the panel area shows for the current selection. */
type View =
  | { kind: "loading" }
  | { kind: "layout"; layout: PanelLayout; warnings: string[] }
  | { kind: "empty"; message: string }
  | { kind: "error"; error: string };

/** Rest value of every named input of a layout: 0, or a custom-range slider's rest value. */
function namedRests(layout: PanelLayout): Map<string, number> {
  const rests = new Map<string, number>();
  for (const n of layoutNamedInputs(layout)) rests.set(namedVar(n), 0);
  for (const w of layout.widgets) {
    if (w.type === "slider" && w.range && typeof w.input === "string" && w.input.startsWith("$")) {
      rests.set(namedVar(w.input as `$${string}`), sliderRest(w.range));
    }
  }
  return rests;
}

export function ControlPanel({ robot, canEditFiles = true }: { robot: CurrentRobot; canEditFiles?: boolean }) {
  const { t } = useTranslation();
  const { session, robotId, slug } = robot;
  const control = useControl();
  const { readOnly } = useLease(robotId);
  const { immersive, showNavigation } = useImmersive();
  const navigate = useNavigate();
  const root = useRef<HTMLDivElement>(null);
  // The robot's panels (null until the first load) and which entry is shown.
  const [entries, setEntries] = useState<PanelEntry[] | null>(null);
  const [selection, setSelectionState] = useState<Selection>("default");
  const [values, setValues] = useState<number[]>(() => control.state.values());
  const [legend, setLegend] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [namedNoteDismissed, setNamedNoteDismissed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Full screen (issues #78/#76): only the canvas and an Exit button; a CSS overlay plus the
  // browser Fullscreen API where available (iOS Safari only gets the overlay).
  const [fullScreen, setFullScreen] = useState(false);

  const tRef = useRef(t);
  tRef.current = t;

  // List and read the robot's panels once per mount (minimal robot rule).
  // While a program runs, commands are refused: the cache of the last load is used instead.
  useEffect(() => {
    let cancelled = false;
    const finish = (list: PanelEntry[]) => {
      if (cancelled) return;
      setEntries(list);
      setSelectionState(resolveSelection(getSelection(robotId), list));
    };
    (async () => {
      if (!session || session.running) return finish(cachedPanels(robotId) ?? []);
      try {
        finish(await loadPanels(session, robotId));
      } catch (e) {
        if (cancelled) return;
        // Translated through a ref: a language change must not re-read the files (minimal robot rule).
        setNotice(tRef.current("xrpcode.control.readFailed", "Could not read the panels: {{message}}", { message: (e as Error).message }));
        finish(cachedPanels(robotId) ?? []);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session, robotId]);

  // What the selection shows.
  const entry = entries?.find((e) => e.path === selection);
  const view: View = useMemo(() => {
    if (entries === null) return { kind: "loading" };
    if (selection === "default") return { kind: "layout", layout: DEFAULT_LAYOUT, warnings: [] };
    if (!entry) return { kind: "loading" };
    if (!entry.layout) return { kind: "error", error: entry.error ?? "" };
    if (entry.layout.widgets.length === 0) return { kind: "empty", message: tRef.current("xrpcode.control.emptyPanel", "This panel has no widgets.") };
    return { kind: "layout", layout: entry.layout, warnings: entry.warnings };
  }, [entries, selection, entry]);
  const layout = view.kind === "layout" ? view.layout : undefined;

  useEffect(() => {
    setBannerDismissed(false);
    setNamedNoteDismissed(false);
  }, [selection, entries]);

  // Hand the shown layout's keys, gamepad map and named inputs to the bridge; cleared on
  // unmount and whenever the selection changes.
  const { setLayoutKeys, setLayoutGamepad, setWantedNames, state } = control;
  useEffect(() => {
    setLayoutKeys(layout?.keys);
    setLayoutGamepad(layout?.gamepad);
    const rests = layout ? namedRests(layout) : new Map<string, number>();
    for (const [name, rest] of rests) state.defineNamed(name, rest);
    setWantedNames(new Set(rests.keys()));
    return () => {
      setLayoutKeys(undefined);
      setLayoutGamepad(undefined);
      setWantedNames(new Set());
    };
  }, [layout, setLayoutKeys, setLayoutGamepad, setWantedNames, state]);

  // Mirror the merged input values (touch + keyboard + gamepad) for the pressed styles.
  useEffect(() => {
    setValues(state.values());
    const off = state.onChange(() => setValues(state.values()));
    return () => {
      off();
      state.reset("touch");
    };
  }, [state]);

  /** Enters full screen from a user tap (the Fullscreen API and the landscape lock need one). */
  const enterFullScreen = useCallback(() => {
    setFullScreen(true);
    if (root.current) void enterControlMode(root.current);
  }, []);

  const leaveFullScreen = useCallback(() => {
    setFullScreen(false);
    void exitControlMode();
  }, []);

  // While full screen: Escape leaves it, and so does the browser leaving its own fullscreen
  // (Esc / back gesture handled by the browser, which never reaches our keydown listener).
  useEffect(() => {
    if (!fullScreen) return;
    // The browser may already be fullscreen when this runs (the request resolves before the effect).
    let wasBrowserFullscreen = !!document.fullscreenElement;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") leaveFullScreen();
    };
    const onFsChange = () => {
      if (document.fullscreenElement) wasBrowserFullscreen = true;
      else if (wasBrowserFullscreen) leaveFullScreen();
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("fullscreenchange", onFsChange);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("fullscreenchange", onFsChange);
    };
  }, [fullScreen, leaveFullScreen]);

  // Leaving the page while full screen releases fullscreen, orientation and wake locks.
  const fullScreenRef = useRef(false);
  fullScreenRef.current = fullScreen;
  useEffect(() => () => {
    if (fullScreenRef.current) void exitControlMode();
  }, []);

  /** Picking an entry shows it at once (the panels are already loaded) and remembers it per robot. */
  const select = (sel: Selection) => {
    setSelection(robotId, sel);
    setSelectionState(sel);
  };

  /** Opens a panel file in the Code page. */
  const editPath = useCallback((path: string) => navigate(`/${slug}/code?open=${encodeURI(path)}`), [navigate, slug]);
  const edit = () => {
    if (entry) editPath(entry.path);
  };

  /** Custom panel: asks for a name, writes the file from the default layout, selects it and opens it for editing. */
  const newFromDefault = async () => {
    if (!session) return;
    const name = window.prompt(t("xrpcode.control.newPanelName", "Name of the new panel"), t("xrpcode.control.newPanelDefaultName", "My panel"));
    if (!name || !name.trim()) return;
    try {
      let path: string;
      try {
        path = await createPanel(session, name.trim(), DEFAULT_LAYOUT);
      } catch (e) {
        if (!(e instanceof PanelExistsError)) throw e;
        if (!window.confirm(t("xrpcode.control.replaceConfirm", "Replace {{path}}?", { path: e.path }))) return;
        path = await createPanel(session, name.trim(), DEFAULT_LAYOUT, { overwrite: true });
      }
      select(path);
      editPath(path);
    } catch (e) {
      setNotice(t("xrpcode.control.writeFailed", "Could not write the panel file: {{message}}", { message: (e as Error).message }));
    }
  };

  const connected = !!session;
  const busy = !!session?.running; // robot commands are refused while a program runs
  const phone = useMediaQuery(PHONE_QUERY);
  const keyMap = buildKeyMap(layout?.keys);

  // Named inputs the shown layout uses that the running program has not declared.
  const missingNamed = useMemo(() => {
    if (!layout || !control.listening) return [];
    return [...layoutNamedInputs(layout)].filter((n) => !control.definedNames.has(namedVar(n)));
  }, [layout, control.listening, control.definedNames]);

  return (
    <div
      ref={root}
      // Full screen: a fixed overlay over the whole site shell (works without the Fullscreen API).
      className={"flex flex-col min-h-0 bg-bg text-fg " + (fullScreen ? "fixed inset-0 z-50" : "h-full relative")}
    >
      {fullScreen && (
        // The only control left in full screen; top center, clear of the default layout's widgets.
        <button
          type="button"
          aria-label={t("xrpcode.control.exitFullScreen", "Exit full screen")}
          title={t("xrpcode.control.exitFullScreen", "Exit full screen")}
          className="icon-btn absolute top-2 left-1/2 -translate-x-1/2 z-10 border border-line bg-surface/90 shadow-pop"
          onClick={leaveFullScreen}
        >
          <Minimize size={16} />
        </button>
      )}
      {!fullScreen && (<>
      {/* Immersive (landscape phone, no site bars): compact header with "Show navigation". */}
      <header className={"flex flex-wrap items-center gap-x-3 gap-y-1 px-3 border-b border-line bg-surface/80 backdrop-blur text-sm " + (immersive ? "py-1" : "py-2")}>
        {immersive && (
          <button type="button" aria-label={t("xrpcode.control.showNavigation", "Show navigation")} title={t("xrpcode.control.showNavigation", "Show navigation")} className="icon-btn border border-line bg-surface" onClick={showNavigation}>
            <PanelTop size={16} />
          </button>
        )}
        <LayoutPicker
          entries={entries ?? []}
          selection={selection}
          onSelect={select}
          onEdit={edit}
          onNewFromDefault={() => void newFromDefault()}
          canEdit={connected && !busy}
          busy={busy}
          hideEdit={!canEditFiles}
          readOnly={readOnly}
        />
        {control.listening && (
          <span className="chip chip-success">
            <span aria-hidden className="dot dot-success" />
            {t("xrpcode.control.listening", "Robot is listening")}
          </span>
        )}
        {control.gamepadName && (
          <span className="chip chip-brand truncate" title={control.gamepadName}>
            <Gamepad2 size={14} /> {control.gamepadName}
          </span>
        )}
        <div className="ml-auto flex items-center gap-2 relative">
          <button type="button" aria-label={t("xrpcode.control.fullScreen", "Full screen")} title={t("xrpcode.control.fullScreen", "Full screen")} className="btn btn-primary btn-sm" onClick={enterFullScreen}>
            <Maximize size={14} />
            <span className="hidden sm:inline">{t("xrpcode.control.fullScreen", "Full screen")}</span>
          </button>
          {!phone && (
            <button type="button" aria-label={t("xrpcode.control.keyboard", "Keyboard")} aria-pressed={legend} className="icon-btn border border-line bg-surface" onClick={() => setLegend((v) => !v)}>
              <Keyboard size={16} />
            </button>
          )}
        </div>
      </header>

      {!phone && legend && (
        <div className="px-3 py-1.5 text-xs text-muted border-b border-line flex flex-wrap gap-x-3 gap-y-1" aria-label={t("xrpcode.control.keyboardLegend", "Keyboard legend")}>
          {describeKeys(keyMap).map((s) => <span key={s} className="kbd">{s}</span>)}
        </div>
      )}
      {notice && <div role="alert" className="banner banner-danger">{notice}</div>}
      {view.kind === "layout" && view.warnings.length > 0 && !bannerDismissed && (
        <div role="status" className="banner banner-warning flex items-start gap-2">
          <ul className="flex-1 list-disc pl-4">{view.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
          <button type="button" aria-label={t("xrpcode.control.dismissWarnings", "Dismiss warnings")} onClick={() => setBannerDismissed(true)}><X size={14} /></button>
        </div>
      )}
      {missingNamed.length > 0 && !namedNoteDismissed && (
        <div role="status" className="banner banner-warning flex items-start gap-2">
          <p className="flex-1">
            {t("xrpcode.control.namedMissing", "The running program does not declare: {{names}}", { names: missingNamed.join(", ") })}
          </p>
          <button type="button" aria-label={t("xrpcode.control.dismissNote", "Dismiss note")} onClick={() => setNamedNoteDismissed(true)}><X size={14} /></button>
        </div>
      )}

      {!connected && <p className="px-3 py-1 text-sm text-muted">{t("xrpcode.control.connectToControl", "Connect to control the robot")}</p>}
      </>)}

      {/* Read only (#131): the canvas disables its widgets (greyed, no pointer events); its own Full screen button stays usable (viewing, not control). */}
      {view.kind === "layout" && <PanelCanvas layout={view.layout} state={state} values={values} disabled={!connected || readOnly} onFullScreen={fullScreen ? undefined : enterFullScreen} />}
      {view.kind === "empty" && (
        <div className="flex-1 flex items-center justify-center p-4 text-center text-muted">
          <p>{view.message}</p>
        </div>
      )}
      {view.kind === "error" && (
        <div className="flex-1 flex flex-col items-center justify-center gap-2 p-4 text-center">
          <p role="alert" className="text-danger">{view.error}</p>
          {canEditFiles && <button type="button" className="btn btn-primary" disabled={readOnly} title={readOnly ? t("xrpcode.readOnly.title", "Read only: controlled by another device") : undefined} onClick={edit}>{t("xrpcode.control.editLayout", "Edit layout")}</button>}
        </div>
      )}
    </div>
  );
}
