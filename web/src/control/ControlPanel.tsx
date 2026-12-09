// The `/(slug)/control` subpage: loads `/control_panel.json` (or the default gamepad) and shows it.
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Gamepad2, Keyboard, Maximize, Minimize, MoreVertical, PanelTop, X } from "lucide-react";
import { RobotError, utf8Decode, utf8Encode } from "@xrpcode/core";
import { useTranslation } from "@/site/i18n";
import { useImmersive } from "@/site/immersive";
import type { CurrentRobot } from "@/site/RobotContext";
import { useControl } from "./ControlBridge";
import { DEFAULT_LAYOUT, readDefaultPref, writeDefaultPref, type DefaultPref } from "./default-layout";
import { enterControlMode, exitControlMode } from "./device";
import { buildKeyMap, describeKeys } from "./keyboard";
import { parseLayout, type PanelLayout } from "./layout";
import { PanelCanvas } from "./PanelCanvas";
import { ProgramBar } from "./ProgramBar";

const PANEL_PATH = "/control_panel.json";

type View =
  | { kind: "loading" }
  | { kind: "layout"; layout: PanelLayout; warnings: string[]; source: "file" | "default" }
  | { kind: "empty"; source: "file" | "default" }
  | { kind: "error"; error: string };

const cacheKey = (robotId: string | null) => "xrpcode.control.layout." + (robotId ?? "");

function readCache(robotId: string | null): string | null {
  try {
    return localStorage.getItem(cacheKey(robotId));
  } catch {
    return null;
  }
}

/** The view for a robot without a panel file, honoring the user's default preference. */
function defaultView(): View {
  return readDefaultPref() === "none"
    ? { kind: "empty", source: "default" }
    : { kind: "layout", layout: DEFAULT_LAYOUT, warnings: [], source: "default" };
}

/** Turns file text into a view (an empty widget list shows nothing: the robot opted out). */
function viewFromText(text: string): View {
  const parsed = parseLayout(text);
  if ("error" in parsed) return { kind: "error", error: parsed.error };
  if (parsed.layout.widgets.length === 0) return { kind: "empty", source: "file" };
  return { kind: "layout", layout: parsed.layout, warnings: parsed.warnings, source: "file" };
}

export function ControlPanel({ robot }: { robot: CurrentRobot }) {
  const { t } = useTranslation();
  const { session, robotId, slug } = robot;
  const control = useControl();
  const { immersive, showNavigation } = useImmersive();
  const navigate = useNavigate();
  const root = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ kind: "loading" });
  const [reloadTick, setReloadTick] = useState(0);
  const [values, setValues] = useState<number[]>(() => control.state.values());
  const [menuOpen, setMenuOpen] = useState(false);
  const [legend, setLegend] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [pref, setPref] = useState<DefaultPref>(readDefaultPref);
  const [notice, setNotice] = useState<string | null>(null);
  // Full screen (issues #78/#76): only the canvas and an Exit button; a CSS overlay plus the
  // browser Fullscreen API where available (iOS Safari only gets the overlay).
  const [fullScreen, setFullScreen] = useState(false);

  const tRef = useRef(t);
  tRef.current = t;

  // Read the panel file once per mount / Reload layout (minimal robot rule).
  useEffect(() => {
    let cancelled = false;
    setBannerDismissed(false);
    (async () => {
      if (!session) {
        setView(defaultView());
        return;
      }
      if (session.running) {
        // Commands are refused while a program runs: use the layout of the last read.
        const cached = readCache(robotId);
        setView(cached !== null ? viewFromText(cached) : defaultView());
        return;
      }
      try {
        const text = utf8Decode(await session.readFile(PANEL_PATH));
        try {
          localStorage.setItem(cacheKey(robotId), text);
        } catch {
          /* cache is optional */
        }
        if (!cancelled) setView(viewFromText(text));
      } catch (e) {
        if (cancelled) return;
        if (e instanceof RobotError && e.code === "not_found") setView(defaultView());
        // Translated through a ref: a language change must not re-read the file (minimal robot rule).
        else setView({ kind: "error", error: tRef.current("xrpcode.control.readFailed", "Could not read /control_panel.json: {{message}}", { message: (e as Error).message }) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session, robotId, reloadTick, pref]);

  // Key overrides of the loaded layout; cleared on unmount.
  const { setLayoutKeys, state } = control;
  const layoutKeys = view.kind === "layout" ? view.layout.keys : undefined;
  useEffect(() => {
    setLayoutKeys(layoutKeys);
    return () => setLayoutKeys(undefined);
  }, [layoutKeys, setLayoutKeys]);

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
    setMenuOpen(false);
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

  const edit = useCallback(() => navigate(`/${slug}/code?open=${encodeURIComponent(PANEL_PATH)}`), [navigate, slug]);

  const createFromDefault = async () => {
    setMenuOpen(false);
    if (!session) return;
    if (view.kind !== "loading" && "source" in view && view.source === "file" && !window.confirm(t("xrpcode.control.replaceConfirm", "Replace the existing /control_panel.json with the default panel?"))) return;
    try {
      await session.writeFile(PANEL_PATH, utf8Encode(JSON.stringify(DEFAULT_LAYOUT, null, 2) + "\n"));
      edit();
    } catch (e) {
      setNotice(t("xrpcode.control.writeFailed", "Could not write the panel file: {{message}}", { message: (e as Error).message }));
    }
  };

  const changePref = (p: DefaultPref) => {
    writeDefaultPref(p);
    setPref(p);
    setMenuOpen(false);
  };

  const connected = !!session;
  const busy = !!session?.running; // robot commands are refused while a program runs
  const keyMap = buildKeyMap(layoutKeys);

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
        {immersive ? (
          <button type="button" aria-label={t("xrpcode.control.showNavigation", "Show navigation")} title={t("xrpcode.control.showNavigation", "Show navigation")} className="icon-btn border border-line bg-surface" onClick={showNavigation}>
            <PanelTop size={16} />
          </button>
        ) : (
          <h1 className="font-semibold tracking-tight truncate">{view.kind === "layout" && view.layout.title ? view.layout.title : t("xrpcode.control.title", "Control")}</h1>
        )}
        <span className={"chip " + (control.listening ? "chip-success" : "")}>
          <span aria-hidden className={"dot " + (control.listening ? "dot-success" : "")} />
          {control.listening ? t("xrpcode.control.listening", "Robot is listening") : t("xrpcode.control.notListening", "Run a program that uses the gamepad")}
        </span>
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
          <button type="button" aria-label={t("xrpcode.control.keyboard", "Keyboard")} aria-pressed={legend} className="icon-btn border border-line bg-surface" onClick={() => setLegend((v) => !v)}>
            <Keyboard size={16} />
          </button>
          <button type="button" aria-label={t("xrpcode.control.menu", "Menu")} className="icon-btn border border-line bg-surface" onClick={() => setMenuOpen((v) => !v)}>
            <MoreVertical size={16} />
          </button>
          {menuOpen && (
            <div role="menu" className="card absolute right-0 top-full mt-1 z-10 w-60 overflow-hidden p-1 shadow-pop text-left">
              <MenuItem disabled={!connected || busy} onClick={() => { setMenuOpen(false); setReloadTick((n) => n + 1); }}>{t("xrpcode.control.reloadLayout", "Reload layout")}</MenuItem>
              <MenuItem onClick={() => { setMenuOpen(false); edit(); }}>{t("xrpcode.control.editLayout", "Edit layout")}</MenuItem>
              <MenuItem disabled={!connected || busy} onClick={() => void createFromDefault()}>{t("xrpcode.control.createFromDefault", "Create from default")}</MenuItem>
              <MenuItem onClick={() => changePref(pref === "gamepad" ? "none" : "gamepad")}>
                {pref === "gamepad" ? t("xrpcode.control.defaultGamepad", "Default panel: gamepad (click for none)") : t("xrpcode.control.defaultNone", "Default panel: none (click for gamepad)")}
              </MenuItem>
            </div>
          )}
        </div>
      </header>

      {legend && (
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

      <ProgramBar session={session} robotId={robotId} />
      {!connected && <p className="px-3 py-1 text-sm text-muted">{t("xrpcode.control.connectToControl", "Connect to control the robot")}</p>}
      </>)}

      {view.kind === "layout" && <PanelCanvas layout={view.layout} state={state} values={values} disabled={!connected} onFullScreen={fullScreen ? undefined : enterFullScreen} />}
      {view.kind === "empty" && (
        <div className="flex-1 flex flex-col items-center justify-center gap-2 text-muted">
          <p>{t("xrpcode.control.noPanel", "This robot has no control panel.")}</p>
          <button type="button" className="btn btn-secondary" disabled={!connected || busy} onClick={() => void createFromDefault()}>{t("xrpcode.control.createOne", "Create one")}</button>
        </div>
      )}
      {view.kind === "error" && (
        <div className="flex-1 flex flex-col items-center justify-center gap-2 p-4 text-center">
          <p role="alert" className="text-danger">{view.error}</p>
          <button type="button" className="btn btn-primary" onClick={edit}>{t("xrpcode.control.editLayout", "Edit layout")}</button>
        </div>
      )}
    </div>
  );
}

function MenuItem({ children, onClick, disabled }: { children: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" role="menuitem" disabled={disabled} onClick={onClick} className="block w-full rounded-md text-left px-3 py-1.5 text-sm hover:bg-surface-2 disabled:opacity-40">
      {children}
    </button>
  );
}
