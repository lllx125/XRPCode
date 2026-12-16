// Import one custom 3D model: convert in a worker, align (units, up axis, rotation,
// always on the ground), preview, and store it in IndexedDB.
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { Canvas } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { Modal } from "@/site/Modal";
import { modelStore, sha256Hex } from "./model-store";
import { loadGlb } from "./RobotModel";
import type { ConvertResult, WorkerMessage } from "./model-import.worker";
import { DEFAULT_BOARD_PLACEMENT, type TwinModel, type Vec3 } from "./twin-file";

const UNITS = { mm: 0.001, cm: 0.01, m: 1, inch: 0.0254 } as const;
type Unit = keyof typeof UNITS;

/** Transform for the chosen alignment: centers x/z at the origin, and "sit on ground" puts min y at 0. */
export function alignTransform(
  bbox: ConvertResult["bbox"],
  opts: { unit: Unit; upAxis: "y" | "z"; quarterTurns: number; sitOnGround: boolean },
): TwinModel["transform"] {
  const scale = UNITS[opts.unit];
  const rotation: Vec3 = [opts.upAxis === "z" ? -Math.PI / 2 : 0, (opts.quarterTurns * Math.PI) / 2, 0];
  // Rotate and scale the 8 corners so we can center x/z at 0 and lift the lowest point to y = 0.
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation)),
    new THREE.Vector3(scale, scale, scale),
  );
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const x of [bbox.min[0], bbox.max[0]])
    for (const yy of [bbox.min[1], bbox.max[1]])
      for (const z of [bbox.min[2], bbox.max[2]]) {
        const p = new THREE.Vector3(x, yy, z).applyMatrix4(m);
        minX = Math.min(minX, p.x);
        maxX = Math.max(maxX, p.x);
        minY = Math.min(minY, p.y);
        minZ = Math.min(minZ, p.z);
        maxZ = Math.max(maxZ, p.z);
      }
  const cx = Number.isFinite(minX) && Number.isFinite(maxX) ? -(minX + maxX) / 2 : 0;
  const y = opts.sitOnGround && Number.isFinite(minY) ? -minY : 0;
  const cz = Number.isFinite(minZ) && Number.isFinite(maxZ) ? -(minZ + maxZ) / 2 : 0;
  return { scale, rotation, position: [cx, y, cz] };
}

/** Runs the conversion in a Worker; 3MF needs `DOMParser`, so it runs on the main thread. */
async function convert(file: File, onProgress: (s: string) => void): Promise<ConvertResult> {
  const data = await file.arrayBuffer();
  if (file.name.toLowerCase().endsWith(".3mf")) {
    const { convertModel } = await import("./model-import.worker");
    return convertModel(file.name, data, onProgress);
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./model-import.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<WorkerMessage>) => {
      if (e.data.type === "progress") onProgress(e.data.step);
      else {
        worker.terminate();
        if (e.data.type === "done") resolve(e.data.result);
        else reject(new Error(e.data.message));
      }
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message));
    };
    worker.postMessage({ fileName: file.name, data }, [data]);
  });
}

function Preview({ glb, transform }: { glb: Uint8Array; transform: TwinModel["transform"] }) {
  const [scene, setScene] = useState<THREE.Group | null>(null);
  useEffect(() => {
    let live = true;
    loadGlb(glb).then((s) => live && setScene(s), () => {});
    return () => {
      live = false;
    };
  }, [glb]);
  return (
    <Canvas camera={{ position: [0.4, 0.3, 0.5], fov: 35, near: 0.01, far: 20 }} className="h-56 w-full rounded-xl bg-surface-2">
      <hemisphereLight args={["#ffffff", "#667788", 1.1]} />
      <directionalLight position={[0.5, 1, 0.8]} intensity={2} />
      <gridHelper args={[1, 20]} />
      <OrbitControls />
      {scene && (
        <group scale={transform.scale} rotation={transform.rotation} position={transform.position}>
          <primitive object={scene} />
        </group>
      )}
    </Canvas>
  );
}

interface Props {
  robotId: string;
  onSaved(model: TwinModel): void;
  onClose(): void;
}

export function ImportModelDialog({ robotId, onSaved, onClose }: Props) {
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<ConvertResult | null>(null);
  const [unit, setUnit] = useState<Unit>("mm");
  const [upAxis, setUpAxis] = useState<"y" | "z">("y");
  const [quarterTurns, setQuarterTurns] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  const transform = useMemo(
    () => (result ? alignTransform(result.bbox, { unit, upAxis, quarterTurns, sitOnGround: true }) : null),
    [result, unit, upAxis, quarterTurns],
  );

  async function pick(f: File | undefined) {
    if (!f) return;
    setFile(f);
    setError(null);
    setResult(null);
    try {
      setResult(await convert(f, setProgress));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setProgress(null);
    }
  }

  async function save() {
    if (!result || !file || !transform) return;
    try {
      const sha256 = await sha256Hex(result.glb);
      await modelStore.putModel(robotId, sha256, result.glb); // replaces the previous model of this robot
      onSaved({
        sha256,
        name: file.name,
        bytes: result.glb.length,
        transform,
        // Every save resets the board, even when the file is unchanged (#113).
        board: { position: [...DEFAULT_BOARD_PLACEMENT.position], rotation: [...DEFAULT_BOARD_PLACEMENT.rotation] },
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const kb = (n: number) => `${(n / 1024).toFixed(0)} KB`;
  return (
    <Modal title="Import model" onClose={onClose}>
      <p className="text-sm text-muted">Choose one .glb, .gltf, .3mf, .stl or .obj file (up to 50 MB). It replaces the standard chassis.</p>
      <input
        ref={input}
        type="file"
        accept=".glb,.gltf,.3mf,.stl,.obj"
        className="input mt-2 file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-brand-soft file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-brand"
        onChange={(e) => pick(e.target.files?.[0])}
      />
      {progress && <p className="mt-2 text-sm text-muted">{progress}...</p>}
      {error && <p role="alert" className="mt-2 banner banner-danger rounded-lg border text-sm">{error}</p>}
      {result && transform && file && (
        <>
          <div className="mt-3">
            <Preview glb={result.glb} transform={transform} />
          </div>
          <p className="mt-2 text-xs text-muted">
            {kb(file.size)} to {kb(result.glb.length)}; {result.trianglesBefore.toLocaleString()} to {result.trianglesAfter.toLocaleString()} triangles
          </p>
          <div className="mt-2 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
            <label className="label flex items-center gap-2">
              Units
              <select value={unit} onChange={(e) => setUnit(e.target.value as Unit)} className="input">
                {Object.keys(UNITS).map((u) => (
                  <option key={u}>{u}</option>
                ))}
              </select>
            </label>
            <label className="label flex items-center gap-2">
              Up axis
              <select value={upAxis} onChange={(e) => setUpAxis(e.target.value as "y" | "z")} className="input">
                <option value="y">Y</option>
                <option value="z">Z</option>
              </select>
            </label>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setQuarterTurns((q) => (q + 1) % 4)}>
              Rotate 90 degrees
            </button>
          </div>
        </>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          Cancel
        </button>
        <button type="button" disabled={!result} className="btn btn-primary" onClick={save}>
          Save
        </button>
      </div>
    </Modal>
  );
}
