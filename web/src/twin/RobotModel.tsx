// The robot's 3D model: the standard XRP, or a custom model plus the XRP board.
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import * as THREE from "three";
import { useThree } from "@react-three/fiber";
import { useGLTF, TransformControls } from "@react-three/drei";
import { snapRotation } from "./Motors";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "meshoptimizer";
import { siteAssetUrl } from "@/site/asset-url";
import { modelStore } from "./model-store";
import type { Chassis, TwinModel, Vec3 } from "./twin-file";

export const STANDARD_MODEL_URL = "/models/xrp/xrp.glb";

/** Camera settings for the "No chassis" view: look at the board centered at the origin, from closer up. */
export const BOARD_VIEW = {
  /** World origin where the board sits when shown without a chassis. */
  target: [0, 0, 0] as [number, number, number],
  /** Multiplies every default camera distance. */
  distanceScale: 0.35,
  /** Close enough to click single header pins (2.54 mm apart). */
  minDistance: 0.03,
};

/**
 * Configures a cloned standard XRP scene for the active chassis mode: in "none" mode,
 * hides everything except `board` and centers `board` at the world origin.
 */
export function prepareStandardScene<T extends THREE.Object3D>(scene: T, chassis: Chassis): T {
  if (chassis === "none") {
    for (const child of scene.children) {
      child.visible = child.name === "board";
      if (child.name === "board") child.position.set(0, 0, 0);
    }
  }
  return scene;
}

/** Parses GLB bytes (meshopt-compressed or not) into a three.js scene. */
export function loadGlb(bytes: Uint8Array): Promise<THREE.Group> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const copy = bytes.slice().buffer as ArrayBuffer;
  return new Promise((resolve, reject) => loader.parse(copy, "", (g) => resolve(g.scene), reject));
}

export type CustomModelState =
  | { status: "none" }
  | { status: "loading" }
  | { status: "missing" } // set in twin.json but not stored in this browser
  | { status: "ready"; scene: THREE.Group };

/** Loads the custom model of `robotId` from IndexedDB when `model` is set. */
export function useCustomModel(robotId: string | null, model: TwinModel | null): CustomModelState {
  const [state, setState] = useState<CustomModelState>({ status: model ? "loading" : "none" });
  const sha = model?.sha256 ?? null;
  useEffect(() => {
    if (!robotId || !sha) {
      setState({ status: "none" });
      return;
    }
    let cancelled = false;
    setState({ status: "loading" });
    (async () => {
      try {
        const stored = await modelStore.getModel(robotId);
        if (!stored || stored.sha256 !== sha) return !cancelled && setState({ status: "missing" });
        const scene = await loadGlb(stored.bytes);
        if (!cancelled) setState({ status: "ready", scene });
      } catch {
        if (!cancelled) setState({ status: "missing" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [robotId, sha]);
  return state;
}

/**
 * Puts a custom chassis on the ground: applies scale and rotation, then picks the y position
 * that brings its lowest point to y = 0 (x and z come from the saved position).
 */
export function groundChassis(chassis: THREE.Object3D, transform: TwinModel["transform"]): void {
  chassis.scale.setScalar(transform.scale);
  chassis.rotation.set(...transform.rotation);
  chassis.position.set(0, 0, 0);
  chassis.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(chassis);
  const lift = Number.isFinite(box.min.y) ? -box.min.y : 0;
  chassis.position.set(transform.position[0], lift, transform.position[2]);
}

interface Props {
  robotId: string | null;
  /** Which chassis to show (twin.chassis). */
  chassis: Chassis;
  model: TwinModel | null;
  custom: CustomModelState;
  /** True while the board is selected on a custom robot (gizmo shown). */
  boardSelected: boolean;
  gizmoMode?: "translate" | "rotate";
  /** Clicking the board on a custom robot selects it. */
  onSelectBoard(): void;
  onBoardChange(board: { position: Vec3; rotation: Vec3 }): void;
  /** Gives the parent the board object: connector markers and wires are attached to it. */
  onBoard(board: THREE.Object3D | null): void;
}

export function RobotModel({ chassis, model, custom, boardSelected, gizmoMode = "translate", onSelectBoard, onBoardChange, onBoard }: Props) {
  const gltf = useGLTF(siteAssetUrl(STANDARD_MODEL_URL));
  // The custom robot is shown only when chosen and loaded; otherwise the standard model
  // (also while a custom model is loading or stored on another computer).
  const useCustom = chassis === "custom" && !!model && custom.status === "ready";
  // Clone so edits (board placement) never touch the cached GLTF shared by the page. The
  // custom case moves the board out of the clone, so switching mode needs a fresh clone.
  const standard = useMemo(
    () => prepareStandardScene(gltf.scene.clone(true), chassis),
    [gltf.scene, useCustom, chassis],
  );

  const board = useMemo(() => standard.getObjectByName("board") ?? null, [standard]);
  // A ref object for TransformControls, not the bare board (see Motors.tsx, issue #100).
  const boardRef = useMemo(() => (board ? { current: board } : undefined), [board]);

  // For a custom model the board is moved out of the standard chassis and placed per twin.json.
  const customRoot = useMemo(() => {
    if (!useCustom || !model || custom.status !== "ready" || !board) return null;
    const root = new THREE.Group();
    const scene = custom.scene.clone(true);
    groundChassis(scene, model.transform);
    root.add(scene);
    return root;
  }, [useCustom, model?.sha256, model?.transform, custom, board]); // eslint-disable-line react-hooks/exhaustive-deps

  // The canvas renders on demand, so a placement change must ask for a new frame (#113).
  const invalidate = useThree((state) => state.invalidate);

  // Attach the board to the custom root (or keep it in the standard scene) and hand it to the
  // parent. A layout effect so the placement is in place before paint and before the parent's
  // next read of the board's world matrix.
  useLayoutEffect(() => {
    if (!board) return;
    if (customRoot) customRoot.add(board); // detach from the standard scene
    onBoard(board);
    return () => onBoard(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board, customRoot]);

  // Apply the saved placement whenever it changes (gizmo release, or Replace file resetting it).
  // Afterwards tell the parent again (it recomputes connector positions from the board's new
  // world matrix) and request a frame: without `invalidate()` the change is not drawn until
  // the next interaction (#113).
  useLayoutEffect(() => {
    if (!customRoot || !model || !board) return;
    board.position.set(...model.board.position);
    board.rotation.set(...model.board.rotation);
    board.updateMatrixWorld(true);
    onBoard(board);
    invalidate();
  }, [customRoot, model?.board, board]); // eslint-disable-line react-hooks/exhaustive-deps

  if (customRoot && board) {
    return (
      <>
        <primitive
          object={customRoot}
          onClick={(e: { object: THREE.Object3D; stopPropagation(): void }) => {
            // Only clicks on the board select it (the connector lights stop their own clicks).
            let o: THREE.Object3D | null = e.object;
            while (o && o !== board) o = o.parent;
            if (!o) return;
            e.stopPropagation();
            onSelectBoard();
          }}
        />
        {boardSelected && (
          <TransformControls
            object={boardRef}
            mode={gizmoMode}
            userData={{ helper: true }}
            onObjectChange={() => {
              if (gizmoMode === "rotate") snapRotation(board);
            }}
            onMouseUp={() =>
              onBoardChange({
                position: board.position.toArray() as Vec3,
                rotation: [board.rotation.x, board.rotation.y, board.rotation.z],
              })
            }
          />
        )}
      </>
    );
  }
  return <primitive object={standard} />;
}
