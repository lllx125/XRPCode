// The /(slug)/twin page: 3D robot with notes on connectors, motors, a custom model and status.
import { RotateCcw, StickyNote } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "@react-three/fiber";
import * as THREE from "three";
import type { RobotInfo } from "@xrpcode/core";
import type { CurrentRobot } from "@/site/RobotContext";
import { useTheme } from "@/site/theme";
import { loadBoardMap, connectorsForInfo, connectorTitle, type Connector } from "./board-map";
import { Connectors } from "./Connectors";
import { ConnectorPopover } from "./ConnectorPopover";
import { AddMotorDialog } from "./AddMotorDialog";
import { ImportModelDialog } from "./ImportModelDialog";
import { Motors } from "./Motors";
import { RobotModel, useCustomModel } from "./RobotModel";
import { StatusPanel } from "./StatusPanel";
import { modelStore } from "./model-store";
import { saveThumbnail } from "./thumbnail";
import { MOTOR_PORT_IDS, type TwinFile, type TwinModel, type TwinMotor, type Vec3 } from "./twin-file";
import { useTwin } from "./twin-sync";
import type { SceneHandle } from "./Scene";

// The canvas is loaded in the browser only (no WebGL during prerendering).
const Scene = lazy(() => import("./Scene").then((m) => ({ default: m.Scene })));

type Selection = { kind: "connector"; id: string } | { kind: "motor"; id: string } | null;

const SAVE_LABEL = {
  saved: "Saved to robot",
  pending: "Will save when connected",
  saving: "Saving...",
  error: "Could not save",
} as const;

export function DigitalTwin({ robot }: { robot: CurrentRobot }) {
  const { twin, update, saved, error } = useTwin(robot);
  const { resolved } = useTheme();
  const readOnly = robot.robotId === null;
  const robotId = robot.robotId;

  const [info, setInfo] = useState<RobotInfo | null>(null);
  const [connectors, setConnectors] = useState<Connector[] | null>(null);
  const [mapError, setMapError] = useState(false);
  const [selection, setSelection] = useState<Selection>(null);
  const [addMotor, setAddMotor] = useState(false);
  const [importing, setImporting] = useState(false);
  const [placeBoard, setPlaceBoard] = useState(false);
  const [gizmoMode, setGizmoMode] = useState<"translate" | "rotate">("translate");
  const [notesOpen, setNotesOpen] = useState(false);
  const [board, setBoard] = useState<THREE.Object3D | null>(null);
  const [mounted, setMounted] = useState(false);
  const scene = useRef<SceneHandle>(null);
  const custom = useCustomModel(robotId, twin.model);

  useEffect(() => setMounted(true), []);
  useEffect(() => {
    robot.session?.info().then(setInfo, () => {}); // cached by the session
  }, [robot.session]);
  useEffect(() => {
    loadBoardMap().then(
      (map) => setConnectors(connectorsForInfo(map, info)),
      () => setMapError(true),
    );
  }, [info]);

  const byId = useMemo(() => new Map((connectors ?? []).map((c) => [c.id, c])), [connectors]);
  const usedPorts = new Set(twin.motors.map((m) => m.port).filter((p): p is string => p !== null));
  const freePorts = (connectors ?? []).filter((c) => c.kind === "motor" && (MOTOR_PORT_IDS as readonly string[]).includes(c.id) && !usedPorts.has(c.id));
  const noMap = connectors !== null && connectors.length === 0;

  /** World position of a connector (board-local position through the board's transform). */
  const portWorld = useCallback(
    (portId: string | null): Vec3 | null => {
      const c = portId ? byId.get(portId) : undefined;
      if (!c || !board) return null;
      board.updateWorldMatrix(true, false);
      return board.localToWorld(new THREE.Vector3(...c.position)).toArray() as Vec3;
    },
    [byId, board],
  );

  // ---- thumbnail: first time the model is shown, and after model/motor changes (3 s debounce) ----
  const thumbKey = JSON.stringify([twin.model?.sha256, twin.motors, !!board]);
  useEffect(() => {
    if (!robotId || !board) return;
    let live = true;
    const t = setTimeout(async () => {
      try {
        const blob = await scene.current?.capture();
        if (live && blob) await saveThumbnail(robotId, blob);
      } catch {
        /* a missing thumbnail is not an error for the user */
      }
    }, 3000);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [robotId, board, thumbKey]);

  // ---- actions ----
  const setNote = (id: string, note: { text: string; link?: string } | null) =>
    update((t) => {
      const notes = { ...t.notes };
      if (note && note.text.trim()) notes[id] = note;
      else delete notes[id];
      return { ...t, notes };
    });
  const patchMotor = (id: string, patch: Partial<TwinMotor>) =>
    update((t) => ({ ...t, motors: t.motors.map((m) => (m.id === id ? { ...m, ...patch } : m)) }));

  function addMotorNow(m: { type: TwinMotor["type"]; label: string; port: string | null }) {
    const at = portWorld(m.port);
    const ids = new Set(twin.motors.map((x) => x.id));
    let n = 1;
    while (ids.has("m" + n)) n++;
    const position: Vec3 = at ? [at[0], at[1] + 0.02, at[2]] : [0, 0.05, 0.05];
    update((t) => ({
      ...t,
      motors: [...t.motors, { id: "m" + n, type: m.type, port: m.port, label: m.label, position, rotation: [0, 0, 0] }],
    }));
    setAddMotor(false);
  }

  const selectedConnector = selection?.kind === "connector" ? byId.get(selection.id) : undefined;
  const selectedMotor = selection?.kind === "motor" ? twin.motors.find((m) => m.id === selection.id) : undefined;
  const noted = useMemo(() => new Set(Object.keys(twin.notes)), [twin.notes]);
  const missingModel = !!twin.model && custom.status === "missing";

  return (
    <div className="relative h-full min-h-[24rem] w-full overflow-hidden bg-bg">
      {mounted && (
        <Suspense fallback={<p className="p-4 text-muted">Loading 3D model...</p>}>
          <Scene ref={scene} dark={resolved === "dark"}>
            <RobotModel
              robotId={robotId}
              model={twin.model}
              custom={custom}
              placeBoard={placeBoard}
              gizmoMode={gizmoMode}
              onBoard={setBoard}
              onBoardChange={(b) => update((t) => (t.model ? { ...t, model: { ...t.model, board: b } } : t))}
            />
            {board && connectors && createPortal(
              <Connectors
                connectors={connectors}
                noted={noted}
                selectedId={selection?.kind === "connector" ? selection.id : null}
                onSelect={(id) => setSelection({ kind: "connector", id })}
              />,
              board,
            )}
            <Motors
              motors={twin.motors}
              selectedId={selection?.kind === "motor" ? selection.id : null}
              gizmoMode={gizmoMode}
              portWorld={portWorld}
              onSelect={(id) => setSelection({ kind: "motor", id })}
              onPlaced={(id, position, rotation) => patchMotor(id, { position, rotation })}
            />
          </Scene>
        </Suspense>
      )}

      {/* One overlay column (issue #70): status + toolbar in one wrapping row, banners under
          it. No per-breakpoint offsets, so phones get at most two short rows. */}
      <div className="pointer-events-none absolute inset-x-3 top-3 flex flex-col items-center gap-2">
      {/* Phones (issue #77): one non-wrapping row, compact status chip left, icon toolbar right. */}
      <div className="flex w-full flex-nowrap sm:flex-wrap items-start justify-between gap-2">
      <div className="pointer-events-auto">
        <StatusPanel robot={robot} />
      </div>

      <div className="pointer-events-auto ml-auto max-w-full shrink-0 card bg-surface/80 backdrop-blur-md flex flex-wrap items-center justify-end gap-1 p-1.5 text-sm">
        {!readOnly && (
          <>
            <button type="button" className="btn btn-ghost btn-sm max-sm:hidden aria-pressed:bg-brand-soft aria-pressed:text-brand" onClick={() => setAddMotor(true)} disabled={noMap || twin.motors.length >= 4}>
              Add motor
            </button>
            {twin.model ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm max-sm:hidden aria-pressed:bg-brand-soft aria-pressed:text-brand"
                onClick={() => {
                  update((t) => ({ ...t, model: null }));
                  if (robotId) void modelStore.deleteModel(robotId);
                }}
              >
                Use standard model
              </button>
            ) : null}
            <button type="button" className="btn btn-ghost btn-sm max-sm:hidden aria-pressed:bg-brand-soft aria-pressed:text-brand" onClick={() => setImporting(true)}>
              Import model
            </button>
            {twin.model && custom.status === "ready" && (
              <button type="button" aria-pressed={placeBoard} className="btn btn-ghost btn-sm max-sm:hidden aria-pressed:bg-brand-soft aria-pressed:text-brand" onClick={() => setPlaceBoard((p) => !p)}>
                Place board
              </button>
            )}
          </>
        )}
        <button type="button" title="Reset view" className="btn btn-ghost btn-sm aria-pressed:bg-brand-soft aria-pressed:text-brand" onClick={() => scene.current?.resetView()}>
          <RotateCcw size={14} className="sm:hidden" aria-hidden />
          <span className="max-sm:sr-only">Reset view</span>
        </button>
        {!readOnly && (
          <button
            type="button"
            className="btn btn-ghost btn-sm max-sm:hidden aria-pressed:bg-brand-soft aria-pressed:text-brand"
            onClick={async () => {
              const blob = await scene.current?.capture();
              if (blob && robotId) await saveThumbnail(robotId, blob);
            }}
          >
            Save picture
          </button>
        )}
        <button type="button" className="btn btn-ghost btn-sm aria-pressed:bg-brand-soft aria-pressed:text-brand" onClick={() => setNotesOpen((o) => !o)} title="Notes">
          <StickyNote size={14} className="sm:hidden" aria-hidden />
          <span className="max-sm:sr-only">Notes</span>
        </button>
        {!readOnly && <span role="status" className="chip">{SAVE_LABEL[saved]}</span>}
      </div>
      </div>

      {(error || mapError || noMap || missingModel || readOnly) && (
        <div role="status" className="pointer-events-auto w-full sm:max-w-md space-y-2 text-left sm:text-center text-xs sm:text-sm [&>p]:max-sm:py-1.5">
          {readOnly && <p className="banner banner-brand rounded-xl border backdrop-blur-md">Connect once to customize this robot.</p>}
          {error && <p className="banner banner-danger rounded-xl border backdrop-blur-md">{error}</p>}
          {mapError && <p className="banner banner-danger rounded-xl border backdrop-blur-md">Could not load the connector map.</p>}
          {noMap && <p className="banner rounded-xl border backdrop-blur-md">No connector map for this board yet.</p>}
          {missingModel && (
            <p className="banner banner-warning rounded-xl border backdrop-blur-md">
              This robot's custom model ({twin.model!.name}) is on another computer. Import it here to see it.
            </p>
          )}
        </div>
      )}
      </div>

      {/* Selected connector or motor panel, centered over the canvas. The overlay only
          centers (clicks pass through to the canvas); each panel scrolls itself, so its
          pop-in transform never adds a scrollbar that would shift it sideways (#64). */}
      <div className="pointer-events-none absolute inset-3 flex items-center justify-center">
        {selectedConnector && (
          <ConnectorPopover
            connector={selectedConnector}
            note={twin.notes[selectedConnector.id]}
            motor={twin.motors.find((m) => m.port === selectedConnector.id)}
            readOnly={readOnly}
            onSave={(n) => setNote(selectedConnector.id, n)}
            onDelete={() => setNote(selectedConnector.id, null)}
            onClose={() => setSelection(null)}
          />
        )}
        {selectedMotor && (
          <MotorMenu
            motor={selectedMotor}
            ports={(connectors ?? []).filter((c) => c.kind === "motor" && (c.id === selectedMotor.port || !usedPorts.has(c.id)))}
            gizmoMode={gizmoMode}
            readOnly={readOnly}
            onGizmoMode={setGizmoMode}
            onPatch={(p) => patchMotor(selectedMotor.id, p)}
            onDelete={() => {
              update((t) => ({ ...t, motors: t.motors.filter((m) => m.id !== selectedMotor.id) }));
              setSelection(null);
            }}
            onClose={() => setSelection(null)}
          />
        )}
      </div>

      {notesOpen && <NotesDrawer twin={twin} byId={byId} onOpen={(id) => { setSelection({ kind: "connector", id }); setNotesOpen(false); }} onClose={() => setNotesOpen(false)} />}

      <a href="/models/CREDITS.md" className="absolute bottom-2 right-3 text-xs text-muted underline hover:text-fg">
        Model credits
      </a>

      {addMotor && <AddMotorDialog freePorts={freePorts} onAdd={addMotorNow} onClose={() => setAddMotor(false)} />}
      {importing && robotId && (
        <ImportModelDialog
          robotId={robotId}
          onClose={() => setImporting(false)}
          onSaved={(model: TwinModel) => {
            update((t: TwinFile) => ({ ...t, model }));
            setImporting(false);
            setPlaceBoard(true); // ask to place the board on the new chassis
          }}
        />
      )}
    </div>
  );
}

/** Rename, change port, move/rotate toggle and delete for the selected motor. */
function MotorMenu(props: {
  motor: TwinMotor;
  ports: Connector[];
  gizmoMode: "translate" | "rotate";
  readOnly: boolean;
  onGizmoMode(m: "translate" | "rotate"): void;
  onPatch(p: Partial<TwinMotor>): void;
  onDelete(): void;
  onClose(): void;
}) {
  const { motor, ports, readOnly } = props;
  return (
    <div role="dialog" aria-label="Motor" className="card pointer-events-auto bg-surface/80 backdrop-blur-md w-72 max-w-full max-h-full overflow-auto animate-pop-in p-3 text-sm shadow-pop">
      <div className="flex items-center justify-between font-semibold">
        {motor.type === "n20" ? "N20 motor" : "XRP motor"}
        <button type="button" aria-label="Close" className="icon-btn h-7 w-7" onClick={props.onClose}>x</button>
      </div>
      <label className="label mt-2 block">
        Name
        <input value={motor.label} disabled={readOnly} onChange={(e) => props.onPatch({ label: e.target.value })} className="input mt-0.5" />
      </label>
      <label className="label mt-2 block">
        Port
        <select value={motor.port ?? ""} disabled={readOnly} onChange={(e) => props.onPatch({ port: e.target.value || null })} className="input mt-0.5">
          {ports.map((c) => (
            <option key={c.id} value={c.id}>{c.label}</option>
          ))}
          <option value="">Not connected</option>
        </select>
      </label>
      <div className="mt-2 flex gap-2">
        {(["translate", "rotate"] as const).map((m) => (
          <button key={m} type="button" aria-pressed={props.gizmoMode === m} className="btn btn-secondary btn-sm aria-pressed:border-brand aria-pressed:bg-brand-soft aria-pressed:text-brand" onClick={() => props.onGizmoMode(m)}>
            {m === "translate" ? "Move" : "Rotate"}
          </button>
        ))}
        {!readOnly && (
          <button type="button" className="btn btn-secondary btn-sm ml-auto text-danger" onClick={props.onDelete}>
            Delete
          </button>
        )}
      </div>
    </div>
  );
}

/** Keyboard and screen-reader access to every connector (and its note). */
function NotesDrawer({ twin, byId, onOpen, onClose }: { twin: TwinFile; byId: Map<string, Connector>; onOpen(id: string): void; onClose(): void }) {
  return (
    <aside aria-label="Notes" className="absolute bottom-0 right-0 top-12 w-72 max-w-full overflow-auto border-l border-line bg-surface/85 p-3 text-sm shadow-pop backdrop-blur-md animate-fade-in">
      <div className="section-title flex items-center justify-between">
        Notes <button type="button" aria-label="Close notes" className="icon-btn h-7 w-7" onClick={onClose}>x</button>
      </div>
      <ul className="mt-2 space-y-1">
        {[...byId.values()].map((c) => (
          <li key={c.id}>
            <button type="button" className="w-full rounded-md px-2 py-1 text-left font-medium hover:bg-surface-2" onClick={() => onOpen(c.id)}>
              {connectorTitle(c)}
            </button>
            {twin.notes[c.id] && <div className="px-2 text-xs text-muted">{twin.notes[c.id].text}</div>}
          </li>
        ))}
      </ul>
    </aside>
  );
}
