import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { Document, NodeIO } from "@gltf-transform/core";
import { EXTMeshoptCompression, KHRMeshQuantization } from "@gltf-transform/extensions";
import {
  dedup,
  joinPrimitives,
  meshopt,
  normals,
  prune,
  quantize,
  reorder,
  simplify,
  weld,
} from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";

import { readBoardOutline, readFootprints } from "./twin-assets/kicad.mjs";
import { boxMesh, cylinderMesh, motorDocument } from "./twin-assets/proxies.mjs";
import { readThreeMF, readThreeMFGroups } from "./twin-assets/threemf.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(__dirname, "../..");
const SUBMODULE_HINT =
  "git submodule update --init --checkout --depth 1 assets-src/SparkFun_XRP_Controller assets-src/XRP-3D-Printing-Files";

const TRIANGLE_BUDGET = 150_000;
const MAX_XRP_BYTES = 3 * 1024 * 1024;

function srgbHexToLinear(hex) {
  const clean = hex.replace("#", "");
  const toLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return [
    toLin(parseInt(clean.slice(0, 2), 16) / 255),
    toLin(parseInt(clean.slice(2, 4), 16) / 255),
    toLin(parseInt(clean.slice(4, 6), 16) / 255),
    1.0,
  ];
}

/**
 * Converts Euler XYZ degrees into a unit quaternion [x, y, z, w].
 * @param {[number, number, number]} deg
 * @returns {[number, number, number, number]}
 */
function eulerXyzDegToQuat(deg) {
  const toRad = Math.PI / 180;
  const x = (deg[0] * toRad) / 2;
  const y = (deg[1] * toRad) / 2;
  const z = (deg[2] * toRad) / 2;
  const cx = Math.cos(x);
  const sx = Math.sin(x);
  const cy = Math.cos(y);
  const sy = Math.sin(y);
  const cz = Math.cos(z);
  const sz = Math.sin(z);
  return [
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz + sx * sy * cz,
    cx * cy * cz - sx * sy * sz,
  ];
}

function applyTransformToNode(node, t) {
  const tr = t.translation_mm ?? [0, 0, 0];
  const rot = t.rotation_deg ?? [0, 0, 0];
  const sc = t.scale ?? 1;
  node.setTranslation([tr[0] * 0.001, tr[1] * 0.001, tr[2] * 0.001]);
  node.setRotation(eulerXyzDegToQuat(rot));
  node.setScale([sc, sc, sc]);
}

function matMul4(a, b) {
  const out = new Float64Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] =
        a[0 * 4 + row] * b[col * 4 + 0] +
        a[1 * 4 + row] * b[col * 4 + 1] +
        a[2 * 4 + row] * b[col * 4 + 2] +
        a[3 * 4 + row] * b[col * 4 + 3];
    }
  }
  return out;
}

function transformPoint4(m, x, y, z) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

function findNodeRecursive(root, name) {
  for (const child of root.listChildren()) {
    if (child.getName() === name) return child;
    const found = findNodeRecursive(child, name);
    if (found) return found;
  }
  return null;
}

/**
 * Computes the bounding box of `targetNode` (and descendants) in `boardNode`-local coordinates.
 */
function nodeBoundsInBoard(boardNode, targetNode) {
  const bounds = {
    min: [Infinity, Infinity, Infinity],
    max: [-Infinity, -Infinity, -Infinity],
  };

  // Accumulate matrix relative to boardNode down to targetNode
  function findMatrixTo(current, matrixFromBoard) {
    if (current === targetNode) return matrixFromBoard;
    for (const child of current.listChildren()) {
      const m = matMul4(matrixFromBoard, child.getMatrix());
      const res = findMatrixTo(child, m);
      if (res) return res;
    }
    return null;
  }

  const rootMat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const startMat = findMatrixTo(boardNode, rootMat);
  if (!startMat) return bounds;

  function visit(node, mat) {
    const mesh = node.getMesh();
    if (mesh) {
      for (const prim of mesh.listPrimitives()) {
        const pos = prim.getAttribute("POSITION");
        if (!pos) continue;
        const arr = pos.getArray();
        for (let i = 0; i < arr.length; i += 3) {
          const [wx, wy, wz] = transformPoint4(mat, arr[i], arr[i + 1], arr[i + 2]);
          if (wx < bounds.min[0]) bounds.min[0] = wx;
          if (wy < bounds.min[1]) bounds.min[1] = wy;
          if (wz < bounds.min[2]) bounds.min[2] = wz;
          if (wx > bounds.max[0]) bounds.max[0] = wx;
          if (wy > bounds.max[1]) bounds.max[1] = wy;
          if (wz > bounds.max[2]) bounds.max[2] = wz;
        }
      }
    }
    for (const child of node.listChildren()) {
      visit(child, matMul4(mat, child.getMatrix()));
    }
  }

  visit(targetNode, startMat);
  return bounds;
}

/**
 * A KiCad net name in display form: "GPIO36/USER_BUTTON" -> "GPIO36 · USER_BUTTON",
 * "~{BOOTSEL}" (KiCad's overbar = active low) -> "BOOTSEL (active low)",
 * "MOTOR_R/4_~{FAULT}" -> "MOTOR_R/4_FAULT (active low)".
 * @param {string} net
 */
export function displayNet(net) {
  if (!net) return "Not connected";
  return net
    .replaceAll("{slash}", "/")
    .replace(/~\{([^}]*)\}/g, "$1")
    // Only the GPIO prefix is a separate name; other slashes belong to the name
    // ("MOTOR_R/4_VREF" is the shared reference of motors R and 4).
    .replace(/^(GPIO\d+)\//, "$1 · ")
    .concat(/~\{/.test(net) ? " (active low)" : "");
}

function round01mm(meters) {
  return Math.round(meters * 10_000) / 10_000;
}

function countNodeTriangles(node) {
  let tris = 0;
  const mesh = node.getMesh();
  if (mesh) {
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices();
      if (idx) {
        tris += Math.floor(idx.getCount() / 3);
      } else {
        const pos = prim.getAttribute("POSITION");
        if (pos) tris += Math.floor(pos.getCount() / 3);
      }
    }
  }
  for (const child of node.listChildren()) {
    tris += countNodeTriangles(child);
  }
  return tris;
}

function countDocTriangles(doc) {
  let total = 0;
  for (const scene of doc.getRoot().listScenes()) {
    for (const child of scene.listChildren()) {
      total += countNodeTriangles(child);
    }
  }
  return total;
}

function gitHead(dir) {
  try {
    return execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "unknown";
  }
}

function requireFile(filePath, label) {
  if (!existsSync(filePath)) {
    throw new Error(
      `Missing ${label}: ${filePath}\nRun:\n  ${SUBMODULE_HINT}`,
    );
  }
}

/**
 * Builds `xrp.glb`, `board-map.json`, motor GLBs, and `CREDITS.md`.
 */
export async function buildTwinAssets(options = {}) {
  const rootDir = options.rootDir ?? DEFAULT_ROOT;
  const outDir = options.outDir ?? path.join(rootDir, "web/public/models");
  const assemblyPath =
    options.assemblyPath ?? path.join(rootDir, "web/scripts/twin-assets/assembly.json");
  const connectorsPath =
    options.connectorsPath ?? path.join(rootDir, "web/scripts/twin-assets/connectors.json");
  const pcbPath =
    options.pcbPath ??
    path.join(rootDir, "assets-src/SparkFun_XRP_Controller/Hardware/SparkFun_XRP_Controller.kicad_pcb");
  const preview = options.preview ?? false;
  const previewDir = options.previewDir ?? path.join(rootDir, "tmp/twin-preview");

  const assembly = JSON.parse(await readFile(assemblyPath, "utf8"));
  const connectors = JSON.parse(await readFile(connectorsPath, "utf8"));

  const boardSrcPath = path.resolve(rootDir, assembly.board.source);
  requireFile(boardSrcPath, "board GLB");
  requireFile(pcbPath, "KiCad PCB file");

  for (const part of assembly.parts) {
    const useThreeMF = part.include && (part.license !== "unknown" || assembly.allowUnknownLicense);
    if (useThreeMF) {
      requireFile(path.resolve(rootDir, part.source), `3MF part "${part.name}"`);
    }
  }

  for (const [motorName, motorSpec] of Object.entries(assembly.motors)) {
    if (motorSpec.source) {
      requireFile(path.resolve(rootDir, motorSpec.source), `motor "${motorName}"`);
    }
  }

  await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);

  const io = new NodeIO()
    .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
    .registerDependencies({
      "meshopt.decoder": MeshoptDecoder,
      "meshopt.encoder": MeshoptEncoder,
    });

  // 1. Board
  const doc = await io.read(boardSrcPath);
  doc.getRoot().getAsset().generator = "XRPCode build-twin-assets";
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  const boardChildren = [...scene.listChildren()];
  const boardNode = doc.createNode("board");
  for (const ch of boardChildren) {
    scene.removeChild(ch);
    boardNode.addChild(ch);
  }
  applyTransformToNode(boardNode, assembly.board.transform);
  scene.addChild(boardNode);

  // 4. Board map (computed in board-local coordinates before optimization/quantization)
  const footprints = await readFootprints(pcbPath);
  // The KiCad board GLB is centered on the board outline: subtracting the outline center
  // turns KiCad millimeters (y down) into board-local x / z (meters).
  const outline = await readBoardOutline(pcbPath);
  const originX = (outline.min[0] + outline.max[0]) / 2;
  const originY = (outline.min[1] + outline.max[1]) / 2;
  const kicadToBoard = ([kx, ky]) => [(kx - originX) / 1000, (ky - originY) / 1000];

  const boards = {};
  const addRecord = (entry, record) => {
    for (const boardId of entry.boards) {
      if (!boards[boardId]) boards[boardId] = { connectors: [] };
      boards[boardId].connectors.push(record);
    }
  };
  for (const entry of connectors) {
    const node = findNodeRecursive(boardNode, entry.ref);
    if (!node) {
      throw new Error(`Connector reference "${entry.ref}" not found in board GLB`);
    }
    const b = nodeBoundsInBoard(boardNode, node);
    const fp = footprints.get(entry.ref);

    if (entry.perPin) {
      // One connector per pad (expansion header rows): exact pad positions from KiCad,
      // height = top of the header body.
      if (!fp) throw new Error(`Footprint "${entry.ref}" not found in the KiCad PCB`);
      for (const pad of fp.pads) {
        const [x, z] = kicadToBoard(pad.at);
        addRecord(entry, {
          id: `${entry.id}_${pad.number}`,
          ref: entry.ref,
          label: displayNet(pad.net),
          kind: entry.kind,
          pin: pad.number,
          group: entry.label,
          pins: pad.net ? [pad.net] : [],
          position: [round01mm(x), round01mm(b.max[1]), round01mm(z)],
          normal: [0, 1, 0],
        });
      }
      continue;
    }

    // The light goes where the plug goes in: the top of the part by default, or the middle
    // of one of its sides ("+z", "-z", "+x", "-x") for edge-facing jacks (USB-C, battery).
    const face = entry.face ?? "top";
    const cxMid = (b.min[0] + b.max[0]) / 2;
    const cyMid = (b.min[1] + b.max[1]) / 2;
    const czMid = (b.min[2] + b.max[2]) / 2;
    const FACES = {
      top: { position: [cxMid, b.max[1], czMid], normal: [0, 1, 0] },
      "+z": { position: [cxMid, cyMid, b.max[2]], normal: [0, 0, 1] },
      "-z": { position: [cxMid, cyMid, b.min[2]], normal: [0, 0, -1] },
      "+x": { position: [b.max[0], cyMid, czMid], normal: [1, 0, 0] },
      "-x": { position: [b.min[0], cyMid, czMid], normal: [-1, 0, 0] },
    };
    if (!Object.hasOwn(FACES, face)) throw new Error(`Connector "${entry.id}": unknown face "${face}"`);
    const [cx, cy, cz] = FACES[face].position;

    const seen = new Set();
    const pins = [];
    if (fp) {
      for (const pad of fp.pads) {
        if (!pad.net) continue;
        if (!pad.net.startsWith("GPIO") && !pad.net.startsWith("MOTOR_")) continue;
        if (seen.has(pad.net)) continue;
        seen.add(pad.net);
        pins.push(pad.net);
      }
    }

    addRecord(entry, {
      id: entry.id,
      ref: entry.ref,
      label: entry.label,
      kind: entry.kind,
      ...(entry.motorIndex !== undefined ? { motorIndex: entry.motorIndex } : {}),
      ...(entry.servoIndex !== undefined ? { servoIndex: entry.servoIndex } : {}),
      pins,
      position: [round01mm(cx), round01mm(cy), round01mm(cz)],
      normal: FACES[face].normal,
    });
  }

  // 2 & 3. Printed parts & license gate
  const usedSources = [
    {
      repo: "sparkfun/SparkFun_XRP_Controller",
      commit: gitHead(path.join(rootDir, "assets-src/SparkFun_XRP_Controller")),
      path: assembly.board.source,
      license: assembly.board.license,
    },
  ];

  const partMeshCache = new Map();
  for (const part of assembly.parts) {
    if (!part.include) continue;
    const cacheKey = JSON.stringify({
      source: part.license === "unknown" && !assembly.allowUnknownLicense ? part.proxy : part.source,
      color: part.color,
    });

    let mesh = partMeshCache.get(cacheKey);
    if (!mesh) {
      const mat = doc
        .createMaterial(part.name)
        .setBaseColorFactor(srgbHexToLinear(part.color))
        .setMetallicFactor(0)
        .setRoughnessFactor(0.8);

      if (part.license === "unknown" && !assembly.allowUnknownLicense) {
        if (part.proxy.box_mm) {
          mesh = boxMesh(doc, part.proxy.box_mm, mat);
        } else if (part.proxy.cylinder_mm) {
          mesh = cylinderMesh(
            doc,
            part.proxy.cylinder_mm[0],
            part.proxy.cylinder_mm[1],
            part.proxy.axis ?? "x",
            32,
            mat,
          );
        } else {
          throw new Error(`Invalid proxy spec for part "${part.name}"`);
        }
      } else {
        const partPath = path.resolve(rootDir, part.source);
        // `objects` (optional) keeps only the named 3MF objects, e.g. drops slicer helper bodies.
        const { positions, indices } = await readThreeMF(partPath, { objects: part.objects });
        const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
        const posAcc = doc.createAccessor().setBuffer(buffer).setType("VEC3").setArray(positions);
        const idxAcc = doc.createAccessor().setBuffer(buffer).setType("SCALAR").setArray(indices);
        const prim = doc
          .createPrimitive()
          .setAttribute("POSITION", posAcc)
          .setIndices(idxAcc)
          .setMaterial(mat);
        mesh = doc.createMesh(part.name).addPrimitive(prim);

        usedSources.push({
          repo: "Open-STEM/V1.0-XRP-3D-Printing-Files",
          commit: gitHead(path.join(rootDir, "assets-src/XRP-3D-Printing-Files")),
          path: part.source,
          license:
            part.license === "unknown"
              ? "unknown, used with Open-STEM's permission"
              : part.license,
        });
      }
      partMeshCache.set(cacheKey, mesh);
    }

    const partNode = doc.createNode(part.name).setMesh(mesh);
    if (part.license === "unknown" && !assembly.allowUnknownLicense && part.proxy.offset_mm) {
      applyTransformToNode(partNode, {
        ...part.transform,
        translation_mm: part.proxy.offset_mm,
      });
    } else {
      applyTransformToNode(partNode, part.transform);
    }
    scene.addChild(partNode);
  }

  // 6. Optimize (never join/flatten nodes so board reference-designator nodes survive)
  await doc.transform(dedup(), weld());

  // Merge primitives within each mesh that share material, mode, and attributes
  // to keep glTF JSON compact without collapsing any Node hierarchy.
  const mats = doc.getRoot().listMaterials();
  for (const mesh of doc.getRoot().listMeshes()) {
    const groups = new Map();
    for (const prim of mesh.listPrimitives()) {
      const key = [
        mats.indexOf(prim.getMaterial()),
        prim.getMode(),
        prim.listSemantics().sort().join(","),
        prim.getIndices() ? 1 : 0,
      ].join("|");
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(prim);
    }
    for (const prims of groups.values()) {
      if (prims.length < 2) continue;
      mesh.addPrimitive(joinPrimitives(prims));
      for (const p of prims) {
        mesh.removePrimitive(p);
        p.dispose();
      }
    }
  }

  let totalTris = countDocTriangles(doc);
  if (totalTris > TRIANGLE_BUDGET) {
    let error = 0.0001;
    for (let attempt = 0; attempt < 12 && totalTris > TRIANGLE_BUDGET; attempt++) {
      const ratio = Math.max(0.55, (TRIANGLE_BUDGET * 0.94) / totalTris);
      await doc.transform(
        simplify({
          simplifier: MeshoptSimplifier,
          ratio,
          error,
          lockBorder: false,
        }),
      );
      totalTris = countDocTriangles(doc);
      error *= 2;
    }
  }

  // Generate normals on any meshes missing NORMAL (e.g. 3MF parts) after simplification
  await doc.transform(normals({ overwrite: false }));

  await doc.transform(
    prune(),
    reorder({ encoder: MeshoptEncoder }),
    quantize(),
    meshopt({ encoder: MeshoptEncoder, level: "medium" }),
  );

  // Write outputs
  const xrpDir = path.join(outDir, "xrp");
  const motorsDir = path.join(outDir, "motors");
  await mkdir(xrpDir, { recursive: true });
  await mkdir(motorsDir, { recursive: true });

  const xrpOutPath = path.join(xrpDir, "xrp.glb");
  await io.write(xrpOutPath, doc);
  const xrpStats = await stat(xrpOutPath);
  if (xrpStats.size > MAX_XRP_BYTES) {
    throw new Error(`xrp.glb exceeds 3 MB budget (${xrpStats.size} bytes)`);
  }

  const boardMapOutPath = path.join(xrpDir, "board-map.json");
  const boardMapJson = {
    version: 1,
    source: "SparkFun_XRP_Controller.kicad_pcb v20",
    boards,
  };
  await writeFile(boardMapOutPath, JSON.stringify(boardMapJson, null, 2) + "\n", "utf8");

  // 5. Motors
  const motorOutputs = [];
  let usedProxyMotors = false;
  for (const [motorName, motorSpec] of Object.entries(assembly.motors)) {
    let mDoc;
    if (motorSpec.source) {
      const groups = await readThreeMFGroups(path.resolve(rootDir, motorSpec.source));
      mDoc = new Document();
      mDoc.getRoot().getAsset().generator = "XRPCode build-twin-assets";
      const mBuf = mDoc.createBuffer();
      const mScene = mDoc.createScene("Scene");
      const bodyNode = mDoc.createNode(motorName);
      if (motorSpec.transform) {
        applyTransformToNode(bodyNode, motorSpec.transform);
      }

      const mesh = mDoc.createMesh(motorName);
      for (const grp of groups) {
        const hex = grp.color ?? "#A5A5A5";
        const isDarkOrRed = hex === "#FF0000" || hex === "#343434";
        const mat = mDoc
          .createMaterial(hex)
          .setBaseColorFactor(srgbHexToLinear(hex))
          .setMetallicFactor(isDarkOrRed ? 0.05 : 0.75)
          .setRoughnessFactor(isDarkOrRed ? 0.55 : 0.35);
        const posAcc = mDoc.createAccessor().setBuffer(mBuf).setType("VEC3").setArray(grp.positions);
        const idxAcc = mDoc.createAccessor().setBuffer(mBuf).setType("SCALAR").setArray(grp.indices);
        mesh.addPrimitive(
          mDoc
            .createPrimitive()
            .setAttribute("POSITION", posAcc)
            .setIndices(idxAcc)
            .setMaterial(mat),
        );
      }
      bodyNode.setMesh(mesh);

      const connMm = motorSpec.connector_mm ?? [-20, 0, 0];
      const connectorNode = mDoc
        .createNode("connector")
        .setTranslation([connMm[0] * 0.001, connMm[1] * 0.001, connMm[2] * 0.001]);

      mScene.addChild(bodyNode).addChild(connectorNode);
      await mDoc.transform(
        normals({ overwrite: false }),
        dedup(),
        weld(),
        prune({ keepLeaves: true }),
        reorder({ encoder: MeshoptEncoder }),
        quantize(),
        meshopt({ encoder: MeshoptEncoder, level: "medium" }),
      );
      usedSources.push({
        repo: "XRPCode (local CAD export)",
        commit: "committed",
        path: motorSpec.source,
        license: motorSpec.license ?? "unspecified",
      });
    } else {
      usedProxyMotors = true;
      mDoc = motorDocument(motorSpec);
      await mDoc.transform(
        prune({ keepLeaves: true }),
        reorder({ encoder: MeshoptEncoder }),
        quantize(),
        meshopt({ encoder: MeshoptEncoder, level: "medium" }),
      );
    }

    const mPath = path.join(motorsDir, `${motorName}.glb`);
    await io.write(mPath, mDoc);
    const mStat = await stat(mPath);
    motorOutputs.push({ name: motorName, path: mPath, bytes: mStat.size });
  }

  // 7. Credits
  const creditsLines = [
    "# 3D Model Credits",
    "",
    "`xrp/xrp.glb` and `xrp/board-map.json` are licensed under **CC BY-SA 4.0** (share-alike of the SparkFun XRP Controller hardware).",
    "",
    "Note: `xrp-beta` shares the `xrp-2350` controller 3D mesh with the subset of connectors present on the beta board (an approximation).",
    "",
    "## Source Files",
    "",
  ];
  for (const s of usedSources) {
    creditsLines.push(
      `- **${s.path}** (${s.repo} @ \`${s.commit}\`, license: ${s.license}) — converted, simplified, recolored and assembled by XRPCode`,
    );
  }
  if (!assembly.allowUnknownLicense) {
    creditsLines.push(
      "- Chassis frame, wheels, and battery cover currently use generated proxy shapes until Open-STEM confirms a license on `Open-STEM/V1.0-XRP-3D-Printing-Files`.",
    );
  }
  if (usedProxyMotors) {
    creditsLines.push("- Proxy motor shapes generated by XRPCode.");
  }
  creditsLines.push("");
  await writeFile(path.join(outDir, "CREDITS.md"), creditsLines.join("\n"), "utf8");

  // 8. Summary
  const summary = {
    xrpBytes: xrpStats.size,
    totalTriangles: totalTris,
    nodes: scene.listChildren().map((n) => ({
      name: n.getName(),
      triangles: countNodeTriangles(n),
    })),
    motors: motorOutputs,
  };

  if (options.log !== false) {
    console.log("Built Digital Twin assets:");
    for (const n of summary.nodes) {
      console.log(`  node ${n.name}: ${n.triangles} triangles`);
    }
    console.log(`  xrp.glb: ${(summary.xrpBytes / 1024).toFixed(1)} KB (${summary.totalTriangles} triangles)`);
    for (const m of summary.motors) {
      console.log(`  ${m.name}.glb: ${(m.bytes / 1024).toFixed(1)} KB`);
    }
  }

  if (preview) {
    await renderPreviewPngs(xrpOutPath, previewDir, rootDir);
  }

  return summary;
}

async function renderPreviewPngs(glbPath, previewDir, rootDir) {
  await mkdir(previewDir, { recursive: true });
  const require = createRequire(import.meta.url);
  const { chromium } = require("playwright");

  const glbBytes = await readFile(glbPath);
  const glbBase64 = glbBytes.toString("base64");

  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><style>body{margin:0;background:#eef2f7;overflow:hidden}</style></head>
<body>
<script type="importmap">
{
  "imports": {
    "three": "/three.module.js",
    "three/addons/": "/jsm/"
  }
}
</script>
<script type="module">
import * as THREE from "three";
import { GLTFLoader } from "/GLTFLoader.js";
import { MeshoptDecoder } from "/meshopt_decoder.module.js";

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(1024, 768);
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xf0f4f8);
scene.add(new THREE.HemisphereLight(0xffffff, 0x778899, 1.3));
const dir = new THREE.DirectionalLight(0xffffff, 1.8);
dir.position.set(0.6, 1.2, 0.8);
scene.add(dir);
scene.add(new THREE.GridHelper(0.4, 20, 0x94a3b8, 0xcbd5e1));

const camera = new THREE.PerspectiveCamera(40, 1024 / 768, 0.01, 10);

const bin = Uint8Array.from(atob("${glbBase64}"), (c) => c.charCodeAt(0)).buffer;
const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
loader.parse(bin, "", (gltf) => {
  scene.add(gltf.scene);
  window.__renderView = (pos, target) => {
    camera.position.set(...pos);
    camera.lookAt(...target);
    renderer.render(scene, camera);
  };
  window.__ready = true;
});
</script>
</body>
</html>`;

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    await routeThreePage(page, html);

    await page.goto("http://twin-preview.local/preview.html");
    await page.waitForFunction(() => window.__ready === true);

    const views = [
      { name: "front.png", pos: [0, 0.14, 0.34], target: [0, 0.03, 0] },
      { name: "side.png", pos: [0.34, 0.14, 0], target: [0, 0.03, 0] },
      { name: "top.png", pos: [0, 0.38, 0.01], target: [0, 0.03, 0] },
    ];
    for (const v of views) {
      await page.evaluate(({ pos, target }) => window.__renderView(pos, target), v);
      await page.screenshot({ path: path.join(previewDir, v.name) });
    }
    console.log(`Preview PNGs written to ${path.relative(rootDir, previewDir)}`);
  } finally {
    await browser.close();
  }
}

/**
 * Serves a three.js page to Playwright without a web server: `/preview.html` is `html`, and
 * three.js, its GLTF loader and the meshopt decoder come from node_modules. Shared by the
 * preview renders and the motor pictures.
 */
async function routeThreePage(page, html) {
  const require = createRequire(import.meta.url);
  const threePkgDir = path.resolve(path.dirname(require.resolve("three")), "..");
  const files = {
    "/three.module.js": path.join(threePkgDir, "build/three.module.js"),
    "/three.core.js": path.join(threePkgDir, "build/three.core.js"),
    "/GLTFLoader.js": path.join(threePkgDir, "examples/jsm/loaders/GLTFLoader.js"),
    "/meshopt_decoder.module.js": path.join(threePkgDir, "examples/jsm/libs/meshopt_decoder.module.js"),
  };
  await page.route("**/*", async (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === "/preview.html") {
      await route.fulfill({ contentType: "text/html", body: html });
    } else if (files[u.pathname]) {
      await route.fulfill({ contentType: "application/javascript", body: await readFile(files[u.pathname]) });
    } else if (u.pathname.startsWith("/jsm/")) {
      await route.fulfill({
        contentType: "application/javascript",
        body: await readFile(path.join(threePkgDir, "examples/jsm", u.pathname.slice(5))),
      });
    } else if (u.pathname.startsWith("/utils/")) {
      await route.fulfill({
        contentType: "application/javascript",
        body: await readFile(path.join(threePkgDir, "examples/jsm", u.pathname.slice(1))),
      });
    } else {
      await route.abort();
    }
  });
}

/**
 * Renders `motors/<name>.png` (256 x 192, transparent) for each motor GLB in `motorsDir`, seen
 * from front-left 30 degrees above and fitted to its bounding box. Used by the Add motor menu.
 */
export async function renderMotorPictures(motorsDir, names = ["xrp-motor", "n20"]) {
  const require = createRequire(import.meta.url);
  const { chromium } = require("playwright");
  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>body{margin:0;background:transparent;overflow:hidden}</style></head>
<body>
<script type="importmap">{"imports":{"three":"/three.module.js","three/addons/":"/jsm/"}}</script>
<script type="module">
import * as THREE from "three";
import { GLTFLoader } from "/GLTFLoader.js";
import { MeshoptDecoder } from "/meshopt_decoder.module.js";
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(2);
renderer.setSize(256, 192);
renderer.setClearColor(0x000000, 0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);
window.__render = (b64) => new Promise((resolve) => {
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x667788, 1.4));
  const dir = new THREE.DirectionalLight(0xffffff, 2);
  dir.position.set(0.5, 1, 0.8);
  scene.add(dir);
  const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  loader.parse(bin, "", (gltf) => {
    scene.add(gltf.scene);
    const box = new THREE.Box3().setFromObject(gltf.scene);
    const center = box.getCenter(new THREE.Vector3());
    const radius = box.getSize(new THREE.Vector3()).length() / 2;
    const camera = new THREE.PerspectiveCamera(30, 256 / 192, radius / 100, radius * 100);
    const dist = radius / Math.sin((15 * Math.PI) / 180) * 1.05;
    const el = (30 * Math.PI) / 180, az = (40 * Math.PI) / 180;
    camera.position.set(center.x + dist * Math.cos(el) * Math.sin(az), center.y + dist * Math.sin(el), center.z + dist * Math.cos(el) * Math.cos(az));
    camera.lookAt(center);
    renderer.render(scene, camera);
    resolve();
  });
});
window.__ready = true;
</script></body></html>`;
  // Software WebGL, so it also works on machines without a GPU (CI, WSL).
  const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 256, height: 192 } });
    await routeThreePage(page, html);
    await page.goto("http://twin-preview.local/preview.html");
    await page.waitForFunction(() => window.__ready === true);
    for (const name of names) {
      const b64 = (await readFile(path.join(motorsDir, `${name}.glb`))).toString("base64");
      await page.evaluate((data) => window.__render(data), b64);
      await page.locator("canvas").screenshot({ path: path.join(motorsDir, `${name}.png`), omitBackground: true });
    }
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const preview = process.argv.includes("--preview");
  const summary = await buildTwinAssets({ preview });
  if (process.argv.includes("--pictures")) {
    await renderMotorPictures(path.join(__dirname, "../public/models/motors"));
    console.log("Motor pictures written to web/public/models/motors/");
  }
  void summary;
}
