// The `/(slug)/control` subpage: loads `/control_panel.json` (or the default gamepad) and shows it.
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Gamepad2, Keyboard, MoreVertical, X } from "lucide-react";
import { RobotError, utf8Decode, utf8Encode } from "@xrpcode/core";
import type { CurrentRobot } from "@/site/RobotContext";
import { useControl } from "./ControlBridge";
import { DEFAULT_LAYOUT, readDefaultPref, writeDefaultPref, type DefaultPref } from "./default-layout";
import { enterControlMode, exitControlMode, isMobileDevice } from "./device";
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
  const { session, robotId, slug } = robot;
  const control = useControl();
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
        else setView({ kind: "error", error: "Could not read /control_panel.json: " + (e as Error).message });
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

  const edit = useCallback(() => navigate(`/${slug}/code?open=${encodeURIComponent(PANEL_PATH)}`), [navigate, slug]);

  const createFromDefault = async () => {
    setMenuOpen(false);
    if (!session) return;
    if (view.kind !== "loading" && "source" in view && view.source === "file" && !window.confirm("Replace the existing /control_panel.json with the default panel?")) return;
    try {
      await session.writeFile(PANEL_PATH, utf8Encode(JSON.stringify(DEFAULT_LAYOUT, null, 2) + "\n"));
      edit();
    } catch (e) {
      setNotice("Could not write the panel file: " + (e as Error).message);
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
    <div ref={root} className="flex flex-col h-full min-h-0 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100">
      <header className="flex items-center gap-3 px-3 py-2 border-b border-neutral-300 dark:border-neutral-700 text-sm">
        <h1 className="font-semibold truncate">{view.kind === "layout" && view.layout.title ? view.layout.title : "Control"}</h1>
        <span className={control.listening ? "text-green-600" : "text-neutral-500"}>
          {control.listening ? "Robot is listening" : "Run a program that uses the gamepad"}
        </span>
        {control.gamepadName && (
          <span className="flex items-center gap-1 text-neutral-500 truncate" title={control.gamepadName}>
            <Gamepad2 size={14} /> {control.gamepadName}
          </span>
        )}
        <div className="ml-auto flex items-center gap-2 relative">
          {isMobileDevice() && (
            <button type="button" className="px-2 py-1 rounded bg-blue-600 text-white" onClick={() => root.current && void enterControlMode(root.current)}>
              Start controller
            </button>
          )}
          <button type="button" aria-label="Keyboard" aria-pressed={legend} className="p-1 rounded border" onClick={() => setLegend((v) => !v)}>
            <Keyboard size={16} />
          </button>
          <button type="button" aria-label="Menu" className="p-1 rounded border" onClick={() => setMenuOpen((v) => !v)}>
            <MoreVertical size={16} />
          </button>
          {menuOpen && (
            <div role="menu" className="absolute right-0 top-full mt-1 z-10 w-60 rounded border bg-white dark:bg-neutral-800 shadow text-left">
              <MenuItem disabled={!connected || busy} onClick={() => { setMenuOpen(false); setReloadTick((n) => n + 1); }}>Reload layout</MenuItem>
              <MenuItem onClick={() => { setMenuOpen(false); edit(); }}>Edit layout</MenuItem>
              <MenuItem disabled={!connected || busy} onClick={() => void createFromDefault()}>Create from default</MenuItem>
              <MenuItem onClick={() => changePref(pref === "gamepad" ? "none" : "gamepad")}>
                Default panel: {pref === "gamepad" ? "gamepad (click for none)" : "none (click for gamepad)"}
              </MenuItem>
              <MenuItem onClick={() => { setMenuOpen(false); if (document.fullscreenElement) void exitControlMode(); else if (root.current) void enterControlMode(root.current); }}>
                Fullscreen
              </MenuItem>
            </div>
          )}
        </div>
      </header>

      {legend && (
        <div className="px-3 py-1 text-xs text-neutral-500 border-b flex flex-wrap gap-x-3" aria-label="Keyboard legend">
          {describeKeys(keyMap).map((s) => <span key={s}>{s}</span>)}
        </div>
      )}
      {notice && <div role="alert" className="px-3 py-1 text-sm bg-red-100 text-red-800">{notice}</div>}
      {view.kind === "layout" && view.warnings.length > 0 && !bannerDismissed && (
        <div role="status" className="flex items-start gap-2 px-3 py-1 text-sm bg-yellow-100 text-yellow-900">
          <ul className="flex-1 list-disc pl-4">{view.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
          <button type="button" aria-label="Dismiss warnings" onClick={() => setBannerDismissed(true)}><X size={14} /></button>
        </div>
      )}

      <ProgramBar session={session} robotId={robotId} />
      {!connected && <p className="px-3 py-1 text-sm text-neutral-500">Connect to control the robot</p>}

      {view.kind === "layout" && <PanelCanvas layout={view.layout} state={state} values={values} disabled={!connected} />}
      {view.kind === "empty" && (
        <div className="flex-1 flex flex-col items-center justify-center gap-2 text-neutral-500">
          <p>This robot has no control panel.</p>
          <button type="button" className="px-3 py-1 rounded border" disabled={!connected || busy} onClick={() => void createFromDefault()}>Create one</button>
        </div>
      )}
      {view.kind === "error" && (
        <div className="flex-1 flex flex-col items-center justify-center gap-2 p-4 text-center">
          <p role="alert" className="text-red-600">{view.error}</p>
          <button type="button" className="px-3 py-1 rounded bg-blue-600 text-white" onClick={edit}>Edit layout</button>
        </div>
      )}
    </div>
  );
}

function MenuItem({ children, onClick, disabled }: { children: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" role="menuitem" disabled={disabled} onClick={onClick} className="block w-full text-left px-3 py-1.5 text-sm hover:bg-neutral-100 dark:hover:bg-neutral-700 disabled:opacity-40">
      {children}
    </button>
  );
}
