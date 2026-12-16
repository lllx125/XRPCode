// The /(slug)/twin page: 3D robot with notes on connectors, motors and their wires, the
// chassis choice (standard / none / custom) and the robot status. See
// specs/digital-twin.md -> DigitalTwin.tsx.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "@react-three/fiber";
import * as THREE from "three";
import type { RobotInfo } from "@xrpcode/core";
import type { CurrentRobot } from "@/site/RobotContext";
import { Modal } from "@/site/Modal";
import { useTheme } from "@/site/theme";
import { loadBoardMap, connectorsForInfo, type Connector } from "./board-map";
import { Connectors } from "./Connectors";
import { ConnectorPopover } from "./ConnectorPopover";
import { AddMotorMenu } from "./AddMotorMenu";
import { MotorContextMenu } from "./MotorContextMenu";
import { ImportModelDialog } from "./ImportModelDialog";
import { LiveWire, Motors, type WireEnd } from "./Motors";
import { NoteCards } from "./NoteCards";
import { RobotModel, customModelBanner, useCustomModel } from "./RobotModel";
import { StatusPanel } from "./StatusPanel";
import { saveThumbnail } from "./thumbnail";
import { MAX_MOTORS, type Chassis, type MotorType, type TwinFile, type TwinModel, type TwinMotor, type Vec3 } from "./twin-file";
import { useTwin } from "./twin-sync";
import type { SceneHandle } from "./Scene";

// The canvas is loaded in the browser only (no WebGL during prerendering).
const Scene = lazy(() => import("./Scene").then((m) => ({ default: m.Scene })));

type Selection = { kind: "connector" | "motor" | "board"; id: string } | null;

const SAVE_LABEL = {
  saved: "Saved to robot",
  pending: "Will save when connected",
  saving: "Saving...",
  error: "Could not save",
} as const;

const CHASSIS_OPTIONS: { value: Chassis; label: string }[] = [
  { value: "standard", label: "Default chassis" },
  { value: "none", label: "No chassis" },
  { value: "custom", label: "Custom robot" },
];

/** Where new motors appear: beside the robot, the first free slot. */
const MOTOR_SLOTS: Vec3[] = [
  [0.12, 0.03, 0.04],
  [-0.12, 0.03, 0.04],
  [0.12, 0.03, -0.06],
  [-0.12, 0.03, -0.06],
];

/** A cover photo chosen by the user; the automatic thumbnail then stops for that robot. */
const coverKey = (robotId: string) => "xrpcode.twin.cover." + robotId;
const hasManualCover = (robotId: string) => {
  try {
    return localStorage.getItem(coverKey(robotId)) === "1";
  } catch {
    return false;
  }
};

export function DigitalTwin({ robot }: { robot: CurrentRobot }) {
  const { twin, update, saved, error } = useTwin(robot);
  const { resolved } = useTheme();
  const readOnly = robot.robotId === null;
  const robotId = robot.robotId;

  const [info, setInfo] = useState<RobotInfo | null>(null);
  const [connectors, setConnectors] = useState<Connector[] | null>(null);
  const [mapError, setMapError] = useState(false);
  const [selection, setSelection] = useState<Selection>(null);
  const [gizmoMode, setGizmoMode] = useState<"translate" | "rotate">("translate");
  const [addMenu, setAddMenu] = useState(false);
  const [importing, setImporting] = useState(false);
  const [customPrompt, setCustomPrompt] = useState(false);
  const [menu, setMenu] = useState<{ motorId: string; x: number; y: number } | null>(null);
  /** The motor whose wire is being connected, and the point under the pointer. */
  const [wiring, setWiring] = useState<{ motorId: string; from: WireEnd } | null>(null);
  const [pointer, setPointer] = useState<Vec3 | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [coverSaved, setCoverSaved] = useState(false);
  const [board, setBoard] = useState<THREE.Object3D | null>(null);
  const [placementVersion, setPlacementVersion] = useState(0);
  const [mounted, setMounted] = useState(false);
  const scene = useRef<SceneHandle>(null);
  const root = useRef<HTMLDivElement>(null);
  /** Where each motor's wire starts (reported by Motors), for the live wire. */
  const motorEnds = useRef(new Map<string, WireEnd>());
  const custom = useCustomModel(robot, twin.model);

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
  const usedPorts = useMemo(() => new Set(twin.motors.map((m) => m.port).filter((p): p is string => p !== null)), [twin.motors]);
  const noMap = connectors !== null && connectors.length === 0;

  /** A temporary hint in the chip at the bottom (replaces the previous one). */
  const hintTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flash = useCallback((text: string, ms = 2500) => {
    setHint(text);
    clearTimeout(hintTimer.current);
    hintTimer.current = setTimeout(() => setHint(null), ms);
  }, []);
  useEffect(() => () => clearTimeout(hintTimer.current), []);

  // World position and normal of every connector, recomputed when the board moves.
  // `placementVersion` is bumped by RobotModel's `onBoard` each time it (re)places the board, so
  // the ports follow a reset board in the same frame (#113).
  const boardPlacement = JSON.stringify([twin.chassis, twin.model?.board, custom.status, placementVersion]);
  const portEnds = useMemo(() => {
    const ends = new Map<string, WireEnd>();
    if (!board) return ends;
    board.updateWorldMatrix(true, false);
    const q = board.getWorldQuaternion(new THREE.Quaternion());
    for (const c of byId.values()) {
      ends.set(c.id, {
        position: board.localToWorld(new THREE.Vector3(...c.position)).toArray() as Vec3,
        direction: new THREE.Vector3(...c.normal).applyQuaternion(q).toArray() as Vec3,
      });
    }
    return ends;
  }, [byId, board, boardPlacement]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- thumbnail: first time the model is shown, and after changes (3 s debounce),
  // unless the user picked a cover photo ----
  const thumbKey = JSON.stringify([twin.model?.sha256, twin.chassis, twin.motors, !!board]);
  useEffect(() => {
    if (!robotId || !board || hasManualCover(robotId)) return;
    let live = true;
    const t = setTimeout(async () => {
      if (hasManualCover(robotId)) return; // a cover was set during the 3 s wait (#115)
      try {
        const blob = await scene.current?.capture();
        // Re-check right before storing: Set cover photo may have been clicked meanwhile (#115).
        if (live && blob && !hasManualCover(robotId)) await saveThumbnail(robotId, blob);
      } catch {
        /* a missing thumbnail is not an error for the user */
      }
    }, 3000);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [robotId, board, thumbKey]);

  // ---- selection, gizmo and wiring ----
  const cancelWiring = useCallback(() => {
    setWiring(null);
    setPointer(null);
  }, []);
  const clearAll = useCallback(() => {
    cancelWiring();
    setSelection(null);
  }, [cancelWiring]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") clearAll();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [clearAll]);

  /** Click on a motor or the board: select it with the move gizmo; clicking it again toggles move/rotate. */
  function selectMovable(kind: "motor" | "board", id: string) {
    if (readOnly) return;
    cancelWiring();
    if (selection?.kind === kind && selection.id === id) {
      setGizmoMode((m) => (m === "translate" ? "rotate" : "translate"));
    } else {
      setSelection({ kind, id });
      setGizmoMode("translate");
    }
  }

  function startWire(motorId: string) {
    if (readOnly) return;
    const from = motorEnds.current.get(motorId);
    if (!from) return;
    setSelection(null);
    setWiring({ motorId, from });
    setPointer(null);
  }

  function clickConnector(id: string) {
    if (!wiring) {
      setSelection({ kind: "connector", id });
      return;
    }
    // Any port may take a motor (issue #101); only one motor per port.
    const owner = twin.motors.find((m) => m.port === id);
    if (owner && owner.id !== wiring.motorId) return flash("That port is in use");
    patchMotor(wiring.motorId, { port: id });
    cancelWiring();
  }

  // ---- actions ----
  const setNote = (id: string, note: { text: string; link?: string } | null) =>
    update((t) => {
      const notes = { ...t.notes };
      // Editing the text keeps where the user put the note's card.
      const position = t.notes[id]?.position;
      if (note && note.text.trim()) notes[id] = position ? { ...note, position } : note;
      else delete notes[id];
      return { ...t, notes };
    });
  const moveNote = (id: string, position: Vec3) =>
    update((t) => (t.notes[id] ? { ...t, notes: { ...t.notes, [id]: { ...t.notes[id], position } } } : t));
  const patchMotor = (id: string, patch: Partial<TwinMotor>) =>
    update((t) => ({ ...t, motors: t.motors.map((m) => (m.id === id ? { ...m, ...patch } : m)) }));
  const deleteMotor = (id: string) => {
    update((t) => ({ ...t, motors: t.motors.filter((m) => m.id !== id) }));
    if (selection?.kind === "motor" && selection.id === id) setSelection(null);
    if (wiring?.motorId === id) cancelWiring();
  };

  function addMotor(type: MotorType) {
    const ids = new Set(twin.motors.map((x) => x.id));
    let n = 1;
    while (ids.has("m" + n)) n++;
    const taken = new Set(twin.motors.map((m) => JSON.stringify(m.position)));
    const position = MOTOR_SLOTS.find((p) => !taken.has(JSON.stringify(p))) ?? MOTOR_SLOTS[0];
    const id = "m" + n;
    update((t) => ({
      ...t,
      motors: [...t.motors, { id, type, port: null, label: "Motor " + n, position, rotation: [0, 0, 0] }],
    }));
    setSelection({ kind: "motor", id });
    setGizmoMode("translate");
    flash("Click the motor's glowing port, then a port on the board", 4000);
  }

  function chooseChassis(value: Chassis) {
    if (value === "custom" && !twin.model) {
      setCustomPrompt(true); // the select stays on the current chassis until a file is saved
      return;
    }
    clearAll();
    update((t) => ({ ...t, chassis: value }));
  }

  async function saveCover() {
    if (!robotId) return;
    // Hide the gizmo and any live wire before rendering (wait for the next frame).
    clearAll();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const blob = await scene.current?.capture("view");
    if (!blob) return;
    await saveThumbnail(robotId, blob);
    try {
      localStorage.setItem(coverKey(robotId), "1");
    } catch {
      /* private mode: the cover is still saved, the automatic one may replace it later */
    }
    setCoverSaved(true);
    setTimeout(() => setCoverSaved(false), 2000);
  }

  const selectedConnector = selection?.kind === "connector" ? byId.get(selection.id) : undefined;
  const menuMotor = menu ? twin.motors.find((m) => m.id === menu.motorId) : undefined;
  // Why the custom model is not drawn (loading, offline, not on the robot...), if it is not (#141).
  const modelBanner =
    twin.chassis === "custom" && twin.model
      ? customModelBanner(custom, twin.model, robot.summary?.connection?.transport === "bluetooth")
      : null;
  // While wiring, every port the motor may take glows: free ones and its own.
  const freePorts = useMemo(
    () => (wiring ? new Set((connectors ?? []).filter((c) => !usedPorts.has(c.id) || twin.motors.find((m) => m.port === c.id)?.id === wiring.motorId).map((c) => c.id)) : undefined),
    [wiring, connectors, usedPorts, twin.motors],
  );
  const labelOf = (portId: string | null) => (portId ? (byId.get(portId)?.label ?? portId) : null);

  // The chip at the bottom: wiring instructions, a temporary hint, or the gizmo mode.
  const chip = custom.saving
    ? "Saving model to robot…"
    : wiring
    ? hint ?? "Click a port on the board to connect"
    : hint ?? (selection?.kind === "motor" || selection?.kind === "board"
        ? gizmoMode === "translate"
          ? "Moving · click again to rotate"
          : "Rotating · click again to move"
        : null);

  return (
    <div ref={root} className="relative h-full min-h-[24rem] w-full overflow-hidden bg-bg" onContextMenu={(e) => menu && e.preventDefault()}>
      {mounted && (
        <Suspense fallback={<p className="p-4 text-muted">Loading 3D model...</p>}>
          <Scene ref={scene} dark={resolved === "dark"} view={twin.chassis === "none" ? "board" : "robot"} onPointerMissed={clearAll}>
            {/* Pointer moves anywhere in the scene move the end of the live wire. */}
            <group onPointerMove={wiring ? (e) => setPointer(e.point.toArray() as Vec3) : undefined}>
              <RobotModel
                robotId={robotId}
                chassis={twin.chassis}
                model={twin.model}
                custom={custom}
                boardSelected={selection?.kind === "board"}
                gizmoMode={gizmoMode}
                onSelectBoard={() => selectMovable("board", "board")}
                onBoard={(b) => {
                  setBoard(b);
                  if (b) setPlacementVersion((v) => v + 1);
                }}
                onBoardChange={(b) => update((t) => (t.model ? { ...t, model: { ...t.model, board: b } } : t))}
              />
              {board && connectors && createPortal(
                <Connectors
                  connectors={connectors}
                  highlighted={freePorts}
                  selectedId={selection?.kind === "connector" ? selection.id : null}
                  onSelect={clickConnector}
                />,
                board,
              )}
              <Motors
                motors={twin.motors}
                selectedId={selection?.kind === "motor" ? selection.id : null}
                gizmoMode={gizmoMode}
                wiringId={wiring?.motorId ?? null}
                dark={resolved === "dark"}
                port={(id) => (id ? (portEnds.get(id) ?? null) : null)}
                portLabel={labelOf}
                onSelect={(id) => selectMovable("motor", id)}
                onContextMenu={(id, x, y) => {
                  if (readOnly) return;
                  const r = root.current?.getBoundingClientRect();
                  setMenu({ motorId: id, x: x - (r?.left ?? 0), y: y - (r?.top ?? 0) });
                }}
                onStartWire={startWire}
                onPlaced={(id, position, rotation) => patchMotor(id, { position, rotation })}
                onConnector={(id, end) => motorEnds.current.set(id, end)}
              />
              <NoteCards
                notes={twin.notes}
                ports={portEnds}
                connectors={byId}
                dark={resolved === "dark"}
                readOnly={readOnly}
                onSelect={(id) => {
                  cancelWiring();
                  setSelection({ kind: "connector", id });
                }}
                onMove={moveNote}
              />
              {wiring && (
                <>
                  {/* Catches the pointer over empty space; clicking it cancels. */}
                  <mesh
                    rotation={[-Math.PI / 2, 0, 0]}
                    userData={{ helper: true }}
                    onClick={(e) => {
                      e.stopPropagation();
                      cancelWiring();
                    }}
                  >
                    <planeGeometry args={[4, 4]} />
                    <meshBasicMaterial visible={false} />
                  </mesh>
                  {pointer && <LiveWire from={wiring.from} to={pointer} dark={resolved === "dark"} />}
                </>
              )}
            </group>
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

      {/* Customizing needs a robot id, so read-only pages have no toolbar (issue #101: no Notes button). */}
      {!readOnly && (
        <div className="pointer-events-auto ml-auto max-w-full shrink-0 card bg-surface/80 backdrop-blur-md flex flex-wrap items-center justify-end gap-1 p-1.5 text-sm">
          <label className="flex items-center gap-1 max-sm:hidden">
            <span className="sr-only">Chassis</span>
            <select
              aria-label="Chassis"
              value={twin.chassis}
              onChange={(e) => chooseChassis(e.target.value as Chassis)}
              className="input h-8 w-auto py-0 text-sm"
            >
              {CHASSIS_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </label>
          <div className="relative max-sm:hidden">
            <button
              type="button"
              aria-expanded={addMenu}
              title={twin.motors.length >= MAX_MOTORS ? "At most 4 motors" : undefined}
              className="btn btn-ghost btn-sm aria-expanded:bg-brand-soft aria-expanded:text-brand"
              onClick={() => setAddMenu((o) => !o)}
              disabled={noMap || twin.motors.length >= MAX_MOTORS}
            >
              Add motor
            </button>
            {addMenu && <AddMotorMenu onPick={addMotor} onClose={() => setAddMenu(false)} />}
          </div>
          {twin.chassis === "custom" && (
            <button type="button" className="btn btn-ghost btn-sm max-sm:hidden" onClick={() => setImporting(true)}>
              Replace file
            </button>
          )}
          {/* Our own hint instead of a native title: it opens under the button, right-aligned and
              wrapping, so it never runs off the screen's right edge. */}
          <div className="group relative max-sm:hidden">
            <button type="button" aria-describedby="cover-hint" className="btn btn-ghost btn-sm" onClick={() => void saveCover()}>
              Set cover photo
            </button>
            <span
              id="cover-hint"
              role="tooltip"
              className="pointer-events-none absolute right-0 top-full z-10 mt-1 hidden w-56 rounded-md bg-black/80 px-2 py-1 text-xs text-white shadow group-hover:block group-focus-within:block"
            >
              Save this view as the robot's picture, shown on its card on the Connection page and in My robots
            </span>
          </div>
          <span role="status" className="chip">{coverSaved ? "Cover photo saved" : SAVE_LABEL[saved]}</span>
        </div>
      )}
      </div>

      {(error || mapError || noMap || modelBanner || readOnly) && (
        <div role="status" className="pointer-events-auto w-full sm:max-w-md space-y-2 text-left sm:text-center text-xs sm:text-sm [&>p]:max-sm:py-1.5">
          {readOnly && <p className="banner banner-brand rounded-xl border backdrop-blur-md">Connect once to customize this robot.</p>}
          {error && <p className="banner banner-danger rounded-xl border backdrop-blur-md">{error}</p>}
          {mapError && <p className="banner banner-danger rounded-xl border backdrop-blur-md">Could not load the connector map.</p>}
          {noMap && <p className="banner rounded-xl border backdrop-blur-md">No connector map for this board yet.</p>}
          {modelBanner && (
            <p className="banner banner-warning rounded-xl border backdrop-blur-md">
              {modelBanner}
              {custom.status === "error" && (
                <button type="button" className="btn btn-secondary btn-sm ml-2" onClick={custom.retry}>
                  Try again
                </button>
              )}
            </p>
          )}
        </div>
      )}
      </div>

      {/* Selected connector panel, centered over the canvas. The overlay only centers (clicks
          pass through to the canvas); the panel scrolls itself (#64). */}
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
      </div>

      {chip && (
        <div role="status" className="pointer-events-none absolute inset-x-0 bottom-8 flex justify-center">
          <span className="chip bg-surface/90 shadow-pop backdrop-blur-md">{chip}</span>
        </div>
      )}

      {menu && menuMotor && (
        <MotorContextMenu
          motor={menuMotor}
          portLabel={labelOf(menuMotor.port)}
          at={{ x: menu.x, y: menu.y }}
          onDisconnect={() => patchMotor(menuMotor.id, { port: null })}
          onDelete={() => deleteMotor(menuMotor.id)}
          onClose={() => setMenu(null)}
        />
      )}

      {customPrompt && (
        <Modal title="Custom robot" onClose={() => setCustomPrompt(false)}>
          <p className="text-sm text-muted">Add a 3D file of your robot: GLB, glTF, 3MF, STL or OBJ.</p>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className="btn btn-secondary" onClick={() => setCustomPrompt(false)}>
              Back
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setCustomPrompt(false);
                setImporting(true);
              }}
            >
              Choose file
            </button>
          </div>
        </Modal>
      )}
      {importing && robotId && (
        <ImportModelDialog
          robot={robot}
          currentModelBytes={twin.model?.bytes ?? 0}
          onClose={() => setImporting(false)}
          onSaved={(model: TwinModel) => {
            // Clear the selection first, then select the (reset) board on the new model (#113).
            clearAll();
            update((t: TwinFile) => ({ ...t, model, chassis: "custom" }));
            setImporting(false);
            // Let the user place the board on the new chassis right away.
            setSelection({ kind: "board", id: "board" });
            setGizmoMode("translate");
          }}
        />
      )}
    </div>
  );
}
