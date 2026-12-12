// The robot's 3D model: the standard XRP, or a custom model plus the XRP board.
import { useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import { useGLTF, TransformControls } from "@react-three/drei";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "meshoptimizer";
import { modelStore } from "./model-store";
import type { TwinModel, Vec3 } from "./twin-file";

export const STANDARD_MODEL_URL = "/models/xrp/xrp.glb";

/**
 * Temporary (issue #90): the chassis parts are not fitted yet, so the standard model shows
 * only the controller board. The board keeps its transform, so motors and wires still line up.
 */
export const BOARD_ONLY = true;

/** Camera settings for the board-only view: look at the board center, from closer up. */
export const BOARD_VIEW = {
  /** Board center in model coordinates (assembly.json board translation, meters). */
  target: [0, 0.038, 0.037] as [number, number, number],
  /** Multiplies every default camera distance. */
  distanceScale: 0.35,
  /** Close enough to click single header pins (2.54 mm apart). */
  minDistance: 0.03,
};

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

interface Props {
  robotId: string | null;
  model: TwinModel | null;
  custom: CustomModelState;
  /** True while the user places the board on a custom model (gizmo shown). */
  placeBoard: boolean;
  /** Gizmo mode while placing. */
  gizmoMode?: "translate" | "rotate";
  onBoardChange(board: { position: Vec3; rotation: Vec3 }): void;
  /** Gives the parent the board object: connector markers and wires are attached to it. */
  onBoard(board: THREE.Object3D | null): void;
  onLoaded?(): void;
}

export function RobotModel({ model, custom, placeBoard, gizmoMode = "translate", onBoardChange, onBoard, onLoaded }: Props) {
  const gltf = useGLTF(STANDARD_MODEL_URL);
  // Clone so edits (board placement) never touch the cached GLTF shared by the page.
  // The custom case moves the board out of the clone, so switching mode needs a fresh clone.
  const useCustom = !!model && custom.status === "ready";
  const standard = useMemo(() => {
    const scene = gltf.scene.clone(true);
    if (BOARD_ONLY) {
      // Hide the chassis: every top-level node except the board.
      for (const child of scene.children) child.visible = child.name === "board";
    }
    return scene;
  }, [gltf.scene, useCustom]); // eslint-disable-line react-hooks/exhaustive-deps

  const board = useMemo(() => {
    const b = standard.getObjectByName("board") ?? null;
    return b;
  }, [standard]);

  // For a custom model the board is moved out of the standard chassis and placed per twin.json.
  const customRoot = useMemo(() => {
    if (!useCustom || !model || custom.status !== "ready" || !board) return null;
    const root = new THREE.Group();
    const chassis = custom.scene.clone(true);
    chassis.scale.setScalar(model.transform.scale);
    chassis.rotation.set(...model.transform.rotation);
    chassis.position.set(...model.transform.position);
    root.add(chassis);
    return root;
  }, [useCustom, model, custom, board]);

  useEffect(() => {
    if (!board) return;
    if (customRoot && model) {
      // Detach from the standard scene, attach to the custom root at the saved placement.
      customRoot.add(board);
      board.position.set(...model.board.position);
      board.rotation.set(...model.board.rotation);
    }
    onBoard(board);
    onLoaded?.();
    return () => onBoard(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board, customRoot]);

  // Keep the board in sync when only the placement changes (for example after the gizmo).
  useEffect(() => {
    if (customRoot && model && board) {
      board.position.set(...model.board.position);
      board.rotation.set(...model.board.rotation);
    }
  }, [customRoot, model?.board, board]); // eslint-disable-line react-hooks/exhaustive-deps

  if (customRoot && board) {
    return (
      <>
        <primitive object={customRoot} />
        {placeBoard && (
          <TransformControls
            object={board}
            mode={gizmoMode}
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

useGLTF.preload(STANDARD_MODEL_URL);
