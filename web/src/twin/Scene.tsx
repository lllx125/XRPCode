// The React Three Fiber canvas: camera, lights, ground grid, OrbitControls.
// It renders only on interaction or change (`frameloop="demand"`) to save power.
import { forwardRef, useImperativeHandle, useEffect, type ReactNode } from "react";
import * as THREE from "three";
import { Canvas, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { renderThumbnail } from "./thumbnail";
import { BOARD_ONLY, BOARD_VIEW } from "./RobotModel";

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
const TARGET: [number, number, number] = BOARD_ONLY ? BOARD_VIEW.target : [0, 0.03, 0];
const DISTANCE_SCALE = BOARD_ONLY ? BOARD_VIEW.distanceScale : 1;
const MIN_DISTANCE = BOARD_ONLY ? BOARD_VIEW.minDistance : 0.15;

/** Camera position `distance` (before the view's distance scale) from the target, at the default angle. */
function viewCamera(distance: number): [number, number, number] {
  const [x, y, z] = defaultCameraPosition(distance * DISTANCE_SCALE);
  return [TARGET[0] + x, TARGET[1] + y, TARGET[2] + z];
}

export interface SceneHandle {
  resetView(): void;
  /** Renders the thumbnail from the default camera (helpers such as the grid are hidden). */
  capture(): Promise<Blob>;
}

/** Lives inside the canvas: exposes the reset/capture functions through the ref. */
const Bridge = forwardRef<SceneHandle, { controlsKey: number }>(function Bridge(_props, ref) {
  const { gl, scene, camera, controls, invalidate, size } = useThree();
  useImperativeHandle(
    ref,
    () => ({
      resetView() {
        camera.position.set(...viewCamera(fitDistance(size.width / Math.max(size.height, 1))));
        const c = controls as unknown as { target: THREE.Vector3; update(): void } | null;
        c?.target.set(...TARGET);
        c?.update();
        invalidate();
      },
      async capture() {
        const cam = new THREE.PerspectiveCamera(35, 320 / 240, 0.01, 10);
        cam.position.set(...viewCamera(0.45));
        cam.lookAt(...TARGET);
        cam.updateMatrixWorld();
        // Hide the grid and the connector markers: the card shows the robot only.
        const hidden: THREE.Object3D[] = [];
        scene.traverse((o) => {
          if (o.userData.helper && o.visible) {
            o.visible = false;
            hidden.push(o);
          }
        });
        try {
          return await renderThumbnail(gl, scene, cam);
        } finally {
          hidden.forEach((o) => (o.visible = true));
          invalidate();
        }
      },
    }),
    [gl, scene, camera, controls, invalidate, size],
  );
  return null;
});

export const Scene = forwardRef<SceneHandle, { dark: boolean; children?: ReactNode }>(function Scene({ dark, children }, ref) {
  return (
    <Canvas
      frameloop="demand"
      dpr={[1, 2]}
      camera={{ position: viewCamera(0.5), fov: 35, near: 0.005, far: 20 }}
      gl={{ preserveDrawingBuffer: true, alpha: true, antialias: true }}
      onCreated={({ gl, camera, size }) => {
        gl.setClearColor(dark ? "#171717" : "#f5f5f5", 1);
        // Fit the first view to the canvas shape (portrait phones need more distance).
        camera.position.set(...viewCamera(fitDistance(size.width / Math.max(size.height, 1))));
        camera.lookAt(...TARGET);
      }}
    >
      <ThemeBackground dark={dark} />
      <hemisphereLight args={["#ffffff", "#667788", 1.1]} />
      <directionalLight position={[0.5, 1, 0.8]} intensity={2} />
      <gridHelper args={[2, 40, dark ? "#555" : "#aaa", dark ? "#333" : "#ddd"]} userData={{ helper: true }} />
      <OrbitControls makeDefault target={TARGET} minDistance={MIN_DISTANCE} maxDistance={2} />
      <Bridge ref={ref} controlsKey={0} />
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
