// Converts a CAD/3D file to one optimized GLB (see specs/digital-twin.md ->
// ImportModelDialog.tsx and model-import.worker.ts). `convertModel` is a plain async
// function so tests (and the 3MF path, which needs `DOMParser`, absent in workers) can
// call it directly; the bottom of the file exposes it as a Web Worker.
import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { ThreeMFLoader } from "three/examples/jsm/loaders/3MFLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { Document, WebIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression } from "@gltf-transform/extensions";
import { dedup, getBounds, meshopt, prune, quantize, simplify, weld } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import { formatBytes } from "./model-store";

export const MAX_INPUT_BYTES = 50 * 1024 * 1024;
export const MAX_OUTPUT_BYTES = 20 * 1024 * 1024;
export const TRIANGLE_TARGET = 150_000;
export const SUPPORTED_EXTENSIONS = ["glb", "gltf", "3mf", "stl", "obj"] as const;

export interface ConvertResult {
  glb: Uint8Array;
  trianglesBefore: number;
  trianglesAfter: number;
  /** Axis-aligned bounding box of the converted model, in the file's own units. */
  bbox: { min: [number, number, number]; max: [number, number, number] };
}

export type ConvertProgress = (step: string) => void;

/** Number of triangles in all mesh primitives of a document. */
function countTriangles(doc: Document): number {
  let n = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices();
      const pos = prim.getAttribute("POSITION");
      n += Math.floor((idx ? idx.getCount() : pos ? pos.getCount() : 0) / 3);
    }
  }
  return n;
}

/** Loads the file with the matching three.js loader (GLB is read directly, see below). */
function loadWithThree(ext: string, data: ArrayBuffer): Promise<THREE.Object3D> {
  switch (ext) {
    case "stl": {
      const mesh = new THREE.Mesh(new STLLoader().parse(data), new THREE.MeshStandardMaterial({ color: 0xcccccc }));
      return Promise.resolve(new THREE.Group().add(mesh));
    }
    case "obj":
      return Promise.resolve(new OBJLoader().parse(new TextDecoder().decode(data)));
    case "3mf":
      return Promise.resolve(new ThreeMFLoader().parse(data));
    case "gltf":
      return new Promise((resolve, reject) =>
        new GLTFLoader().parse(new TextDecoder().decode(data), "", (g) => resolve(g.scene), reject),
      );
    default:
      return Promise.reject(new Error(`Unsupported file type .${ext}`));
  }
}

/** Triangle targets tried, in order, when the GLB must fit the robot's budget (#141). */
export const ROBOT_TRIANGLE_TARGETS = [60_000, 30_000, 15_000, 8_000, 4_000, 2_000];

export interface ConvertOptions {
  /** Largest GLB (bytes) the result may be; the model is simplified further until it fits. */
  maxBytes?: number;
}

/** Quantizes, meshopt-compresses and serializes a document (the last step of every pass). */
async function compressToGlb(io: WebIO, doc: Document): Promise<Uint8Array> {
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  await doc.transform(quantize(), meshopt({ encoder: MeshoptEncoder, level: "medium" }));
  return io.writeBinary(doc);
}

/** Converts any supported input into an optimized, meshopt-compressed GLB. */
export async function convertModel(
  fileName: string,
  data: ArrayBuffer,
  onProgress: ConvertProgress = () => {},
  opts: ConvertOptions = {},
): Promise<ConvertResult> {
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  if (!(SUPPORTED_EXTENSIONS as readonly string[]).includes(ext)) throw new Error(`Unsupported file type .${ext}`);
  if (data.byteLength > MAX_INPUT_BYTES) throw new Error("The file is larger than 50 MB");

  await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready, MeshoptSimplifier.ready]);
  const io = new WebIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ "meshopt.decoder": MeshoptDecoder, "meshopt.encoder": MeshoptEncoder });

  let doc: Document;
  if (ext === "glb") {
    // A GLB already is a glTF binary: skip the three.js round trip (keeps materials exactly).
    onProgress("Reading");
    doc = await io.readBinary(new Uint8Array(data));
  } else {
    onProgress("Loading");
    const root = await loadWithThree(ext, data);
    onProgress("Converting");
    const exported = await new GLTFExporter().parseAsync(root, { binary: true });
    doc = await io.readBinary(new Uint8Array(exported as ArrayBuffer));
  }

  const trianglesBefore = countTriangles(doc);

  onProgress("Optimizing");
  await doc.transform(dedup(), weld(), prune());
  // The robot budget may need several simplification passes, each starting again from the
  // welded model, so keep a serialized copy of it before the first (lossy) pass.
  const welded = opts.maxBytes !== undefined ? await io.writeBinary(doc) : null;
  if (trianglesBefore > TRIANGLE_TARGET) {
    onProgress("Simplifying");
    await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: TRIANGLE_TARGET / trianglesBefore, error: 0.001 }));
  }
  onProgress("Compressing");
  let glb = await compressToGlb(io, doc);

  if (welded && opts.maxBytes !== undefined && glb.byteLength > opts.maxBytes) {
    let fits = false;
    for (const target of ROBOT_TRIANGLE_TARGETS) {
      onProgress(`Shrinking to fit the robot (${target.toLocaleString("en-US")} triangles)`);
      const pass = await io.readBinary(welded);
      const triangles = countTriangles(pass);
      if (target < triangles) {
        await pass.transform(simplify({ simplifier: MeshoptSimplifier, ratio: target / triangles, error: 0.01 }));
      }
      glb = await compressToGlb(io, pass);
      doc = pass;
      if (glb.byteLength <= opts.maxBytes) {
        fits = true;
        break;
      }
    }
    if (!fits) {
      throw new Error(
        `This model is too large for the robot even after simplifying (${formatBytes(glb.byteLength)}, at most ${formatBytes(opts.maxBytes)}). Export a simpler model.`,
      );
    }
  }

  if (glb.byteLength > MAX_OUTPUT_BYTES) throw new Error("Simplify the model further in your CAD export");
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  const b = getBounds(scene);
  return {
    glb,
    trianglesBefore,
    trianglesAfter: countTriangles(doc),
    bbox: { min: b.min as [number, number, number], max: b.max as [number, number, number] },
  };
}

// ---- Web Worker glue (only active inside a worker) ----------------------------------------

export type WorkerRequest = { fileName: string; data: ArrayBuffer; maxBytes?: number };
export type WorkerMessage =
  | { type: "progress"; step: string }
  | { type: "done"; result: ConvertResult }
  | { type: "error"; message: string };

const scope = globalThis as unknown as { postMessage(m: WorkerMessage, t?: Transferable[]): void; onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null };
// `WorkerGlobalScope` exists only inside workers, so importing this file elsewhere is harmless.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- WorkerGlobalScope is not in the DOM lib
if (typeof (globalThis as any).WorkerGlobalScope !== "undefined" && self instanceof (globalThis as any).WorkerGlobalScope) {
  scope.onmessage = async (e) => {
    try {
      const result = await convertModel(e.data.fileName, e.data.data, (step) => scope.postMessage({ type: "progress", step }), { maxBytes: e.data.maxBytes });
      scope.postMessage({ type: "done", result }, [result.glb.buffer as ArrayBuffer]);
    } catch (err) {
      scope.postMessage({ type: "error", message: err instanceof Error ? err.message : String(err) });
    }
  };
}
