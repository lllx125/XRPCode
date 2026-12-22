// The React Three Fiber canvas: camera, lights, ground grid, OrbitControls.
// It renders only on interaction or change (`frameloop="demand"`) to save power.
import { forwardRef, useImperativeHandle, useEffect, useRef, type ReactNode } from "react";
import * as THREE from "three";
import { Canvas, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { renderThumbnail, SQUARE_SIZE } from "./thumbnail";
import { BOARD_VIEW } from "./RobotModel";

/**
 * Default camera distance for a canvas of this aspect ratio (width / height). The FOV is
 * vertical, so a narrow (portrait phone) canvas needs the camera farther back to show the
 * whole chassis (issue #70).
 */
export function fitDistance(aspect: number): number {
  return aspect >= 1.2 ? 0.5 : (0.5 * 1.2) / Math.max(aspect, 0.3);
}

/** Default camera: front-left of the robot (robot faces +Z, its left is +X), 35 degrees above. */
export function defaultCameraPosition(distance = 0.5): [number, number, number] {
  const el = (35 * Math.PI) / 180;
  const az = (40 * Math.PI) / 180;
  return [distance * Math.cos(el) * Math.sin(az), distance * Math.sin(el), distance * Math.cos(el) * Math.cos(az)];
}
/** What the camera frames: the whole robot, or the board alone ("No chassis"). */
export type SceneView = "robot" | "board";

const VIEWS: Record<SceneView, { target: [number, number, number]; distanceScale: number }> = {
  robot: { target: [0, 0.03, 0.04], distanceScale: 1 },
  board: { target: BOARD_VIEW.target, distanceScale: BOARD_VIEW.distanceScale },
};
/** Close enough to click single header pins (2.54 mm apart). */
const MIN_DISTANCE = BOARD_VIEW.minDistance;

/** Camera position `distance` (before the view's distance scale) from the view's target, at the default angle. */
function viewCamera(view: SceneView, distance: number): [number, number, number] {
  const { target, distanceScale } = VIEWS[view];
  const [x, y, z] = defaultCameraPosition(distance * distanceScale);
  return [target[0] + x, target[1] + y, target[2] + z];
}

export interface SceneHandle {
  /**
   * Renders the thumbnail with helpers (grid, lights, gizmos) hidden: from the view's default
   * camera (`default`), or from the current camera (`view`, for "Set cover photo").
   */
  capture(from?: "default" | "view"): Promise<Blob>;
}

/** The camera fields `viewCaptureCamera` reads (a real PerspectiveCamera satisfies it). */
interface CameraLike {
  isPerspectiveCamera?: boolean;
  fov: number;
  zoom: number;
  near: number;
  far: number;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
}

/**
 * Square capture camera for "Set cover photo" (#115): a copy of the user's camera whose vertical
 * `fov` is adjusted so the square shows the central square of the viewport (what `object-cover`
 * on a square card shows). `aspect` is the viewport's width / height. The check is
 * `isPerspectiveCamera`, never `instanceof` (fails with two bundled copies of three, #100);
 * returns null for any other camera.
 */
export function viewCaptureCamera(camera: CameraLike, aspect: number): THREE.PerspectiveCamera | null {
  if (!camera.isPerspectiveCamera) return null;
  // Wider than tall: the square spans the full height, so fov is unchanged. Taller than
  // wide: the square spans the full width, so the vertical fov shrinks by the aspect.
  const fov = aspect >= 1 ? camera.fov : (2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * aspect) * 180) / Math.PI;
  const cam = new THREE.PerspectiveCamera(fov, 1, camera.near, camera.far);
  cam.zoom = camera.zoom;
  cam.position.copy(camera.position);
  cam.quaternion.copy(camera.quaternion);
  cam.updateProjectionMatrix();
  return cam;
}

/** Lives inside the canvas: frames the view and exposes `capture` through the ref. */
const Bridge = forwardRef<SceneHandle, { view: SceneView }>(function Bridge({ view }, ref) {
  const { gl, scene, camera, controls, invalidate, size } = useThree();

  // Frame the view whenever it changes (switching chassis), including the first time the
  // controls exist. Fits the distance to the canvas shape (portrait phones need more).
  const framedView = useRef<SceneView | null>(null);
  useEffect(() => {
    const c = controls as unknown as { target: THREE.Vector3; update(): void } | null;
    if (!c || framedView.current === view) return;
    framedView.current = view;
    camera.position.set(...viewCamera(view, fitDistance(size.width / Math.max(size.height, 1))));
    c.target.set(...VIEWS[view].target);
    c.update();
    invalidate();
  }, [view, controls, camera, size, invalidate]);

  useImperativeHandle(
    ref,
    () => ({
      async capture(from = "default") {
        let cam = from === "view" ? viewCaptureCamera(camera as unknown as CameraLike, size.width / Math.max(size.height, 1)) : null;
        const square = !!cam;
        if (!cam) {
          cam = new THREE.PerspectiveCamera(35, 320 / 240, 0.005, 20);
          cam.position.set(...viewCamera(view, 0.45));
          cam.lookAt(...VIEWS[view].target);
        }
        cam.updateMatrixWorld();
        // Hide the grid, the lights and gizmos: the card shows the robot only.
        const hidden: THREE.Object3D[] = [];
        scene.traverse((o) => {
          if (o.userData.helper && o.visible) {
            o.visible = false;
            hidden.push(o);
          }
        });
        try {
          return await renderThumbnail(gl, scene, cam, square ? SQUARE_SIZE : undefined);
        } finally {
          hidden.forEach((o) => (o.visible = true));
          invalidate();
        }
      },
    }),
    [gl, scene, camera, invalidate, view, size],
  );
  return null;
});

interface SceneProps {
  dark: boolean;
  view: SceneView;
  /** A click that hit nothing interactive (clears the selection). */
  onPointerMissed?(): void;
  children?: ReactNode;
}

export const Scene = forwardRef<SceneHandle, SceneProps>(function Scene({ dark, view, onPointerMissed, children }, ref) {
  return (
    <Canvas
      data-testid="twin-canvas"
      frameloop="demand"
      dpr={[1, 2]}
      camera={{ position: viewCamera(view, 0.5), fov: 35, near: 0.005, far: 20 }}
      gl={{ preserveDrawingBuffer: true, alpha: true, antialias: true }}
      onPointerMissed={(e) => {
        if (e.button === 0) onPointerMissed?.();
      }}
      onCreated={({ gl }) => gl.setClearColor(dark ? "#171717" : "#f5f5f5", 1)}
    >
      <ThemeBackground dark={dark} />
      <hemisphereLight args={["#ffffff", "#667788", 1.1]} />
      <directionalLight position={[0.5, 1, 0.8]} intensity={2} />
      <gridHelper args={[2, 40, dark ? "#555" : "#aaa", dark ? "#333" : "#ddd"]} userData={{ helper: true }} />
      <OrbitControls makeDefault target={VIEWS[view].target} minDistance={MIN_DISTANCE} maxDistance={2} />
      <Bridge ref={ref} view={view} />
      {children}
    </Canvas>
  );
});

/** Follows the site theme without recreating the canvas. */
function ThemeBackground({ dark }: { dark: boolean }) {
  const { scene, invalidate } = useThree();
  useEffect(() => {
    scene.background = new THREE.Color(dark ? "#171717" : "#f5f5f5");
    invalidate();
  }, [dark, scene, invalidate]);
  return null;
}

export default Scene;
