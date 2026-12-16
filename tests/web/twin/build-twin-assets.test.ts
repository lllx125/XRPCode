import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { Document, NodeIO } from "@gltf-transform/core";
import { EXTMeshoptCompression, KHRMeshQuantization } from "@gltf-transform/extensions";
import { zipSync } from "fflate";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildTwinAssets, displayNet } from "../../../web/scripts/build-twin-assets.mjs";
import { readBoardOutline, readFootprints } from "../../../web/scripts/twin-assets/kicad.mjs";
import { boxMesh } from "../../../web/scripts/twin-assets/proxies.mjs";
import { readThreeMF, readThreeMFGroups } from "../../../web/scripts/twin-assets/threemf.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");
const FIXTURES = path.join(__dirname, "fixtures");

function makeBox3MF({ unit = "millimeter", twoObjects = false } = {}) {
  // Unit cube from (0,0,0) to (1,1,1)
  const verts = [
    [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0],
    [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1],
  ];
  const tris = [
    [0, 2, 1], [0, 3, 2],
    [4, 5, 6], [4, 6, 7],
    [0, 1, 5], [0, 5, 4],
    [2, 3, 7], [2, 7, 6],
    [0, 4, 7], [0, 7, 3],
    [1, 2, 6], [1, 6, 5],
  ];
  const vXml = verts.map(([x, y, z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`).join("");
  const tXml = tris.map(([a, b, c]) => `<triangle v1="${a}" v2="${b}" v3="${c}"/>`).join("");

  let resources;
  let build;
  if (twoObjects) {
    resources = `
      <object id="1" type="model">
        <mesh><vertices>${vXml}</vertices><triangles>${tXml}</triangles></mesh>
      </object>
      <object id="2" type="model">
        <components>
          <component objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>
          <component objectid="1" transform="1 0 0 0 1 0 0 0 1 2 0 0"/>
        </components>
      </object>`;
    build = `<item objectid="2"/>`;
  } else {
    resources = `
      <object id="1" type="model">
        <mesh><vertices>${vXml}</vertices><triangles>${tXml}</triangles></mesh>
      </object>`;
    build = `<item objectid="1"/>`;
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="${unit}" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <resources>${resources}</resources>
  <build>${build}</build>
</model>`;

  return zipSync({ "3D/3dmodel.model": new TextEncoder().encode(xml) });
}

async function makeFixtureBoardGLB(outPath) {
  const doc = new Document();
  const buf = doc.createBuffer();
  const scene = doc.createScene("Scene");

  const j16 = doc.createNode("J16").setMesh(boxMesh(doc, [10, 6, 4])).setTranslation([-0.02, 0.003, -0.01]);
  const j8 = doc.createNode("J8").setMesh(boxMesh(doc, [8, 4, 4])).setTranslation([0.02, 0.002, 0.01]);
  // Ensure buffer is referenced
  for (const acc of doc.getRoot().listAccessors()) acc.setBuffer(buf);

  scene.addChild(j16).addChild(j8);
  const io = new NodeIO();
  await io.write(outPath, doc);
}

describe("Digital Twin asset build tools", () => {
  let tmpDir;

  beforeAll(async () => {
    await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
    tmpDir = await mkdtemp(path.join(os.tmpdir(), "xrp-twin-test-"));
  });

  afterAll(async () => {
    if (tmpDir) await rm(tmpDir, { recursive: true, force: true });
  });

  it("threemf.mjs resolves two-object component transforms and inch units to meters", async () => {
    const file = path.join(tmpDir, "two-object.3mf");
    await writeFile(file, makeBox3MF({ unit: "inch", twoObjects: true }));

    const { positions, indices } = await readThreeMF(file);
    expect(positions.length / 3).toBe(16);
    expect(indices.length / 3).toBe(24);

    let minX = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < positions.length; i += 3) {
      minX = Math.min(minX, positions[i]);
      maxX = Math.max(maxX, positions[i]);
      maxY = Math.max(maxY, positions[i + 1]);
    }
    expect(minX).toBeCloseTo(0, 6);
    expect(maxX).toBeCloseTo(3 * 0.0254, 6);
    expect(maxY).toBeCloseTo(1 * 0.0254, 6);
  });

  it("threemf.mjs keeps only the listed objects and rejects unknown names", async () => {
    // Two named unit cubes; "b" is moved 5 mm along x by its component transform.
    const cube = (id, name) => `<object id="${id}" name="${name}" type="model"><mesh><vertices>` +
      [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]].map(([x, y, z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`).join("") +
      `</vertices><triangles><triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="1" v3="3"/></triangles></mesh></object>`;
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <resources>${cube(1, "a")}${cube(2, "b")}
    <object id="3" type="model"><components>
      <component objectid="1"/><component objectid="2" transform="1 0 0 0 1 0 0 0 1 5 0 0"/>
    </components></object>
  </resources>
  <build><item objectid="3"/></build>
</model>`;
    const file = path.join(tmpDir, "named-objects.3mf");
    await writeFile(file, zipSync({ "3D/3dmodel.model": new TextEncoder().encode(xml) }));

    expect((await readThreeMF(file)).positions.length / 3).toBe(8);
    const onlyB = await readThreeMF(file, { objects: ["b"] });
    expect(onlyB.positions.length / 3).toBe(4);
    expect(onlyB.indices.length / 3).toBe(2);
    expect(Math.min(...Array.from(onlyB.positions).filter((_, i) => i % 3 === 0))).toBeCloseTo(0.005, 6);
    await expect(readThreeMF(file, { objects: ["missing"] })).rejects.toThrow('Unknown 3MF object "missing"');
  });

  it("kicad.mjs reads footprints and normalizes {slash} in net names", async () => {
    const footprints = await readFootprints(path.join(FIXTURES, "sample.kicad_pcb"));
    expect(footprints.size).toBe(2);

    const j16 = footprints.get("J16");
    expect(j16).toBeDefined();
    expect(j16.value).toBe("Conn_01x06");
    expect(j16.pads.map((p) => p.net)).toEqual([
      "MOTOR_L_OUT+",
      "GPIO30/ENCODER_LA",
      "GND",
      "GPIO30/ENCODER_LA",
    ]);

    const j8 = footprints.get("J8");
    expect(j8).toBeDefined();
    expect(j8.pads.map((p) => p.net)).toEqual(["GPIO16/SERVO_1", "+5V"]);
  });

  it("kicad.mjs places rotated pads on the board and reads the Edge.Cuts outline", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "kicad-rot-"));
    try {
      const pcb = path.join(dir, "rot.kicad_pcb");
      await writeFile(
        pcb,
        `(kicad_pcb (footprint "X" (layer "F.Cu") (at 10 20 90) (property "Reference" "J4")
           (pad "1" thru_hole circle (at 0 0) (net 1 "GND"))
           (pad "2" thru_hole circle (at 2.54 0) (net 2 "GPIO36{slash}USER_BUTTON")))
         (gr_rect (start 0 0) (end 60 50) (layer "Edge.Cuts")))`,
      );
      const j4 = (await readFootprints(pcb)).get("J4");
      expect(j4.at).toEqual([10, 20, 90]);
      expect(j4.pads[0].at[0]).toBeCloseTo(10, 9);
      expect(j4.pads[0].at[1]).toBeCloseTo(20, 9);
      // A +90 degree footprint turns the pad row from +x to -y (up the screen in KiCad).
      expect(j4.pads[1].at[0]).toBeCloseTo(10, 9);
      expect(j4.pads[1].at[1]).toBeCloseTo(17.46, 9);
      expect(await readBoardOutline(pcb)).toEqual({ min: [0, 0], max: [60, 50] });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("displayNet formats KiCad net names for labels", () => {
    expect(displayNet("GPIO36{slash}USER_BUTTON")).toBe("GPIO36 · USER_BUTTON");
    expect(displayNet("~{BOOTSEL}")).toBe("BOOTSEL (active low)");
    expect(displayNet("MOTOR_R/4_~{FAULT}")).toBe("MOTOR_R/4_FAULT (active low)");
    expect(displayNet("")).toBe("Not connected");
  });

  it("full build handles license gate, board-map tops, missing ref errors, budget, and determinism", async () => {
    const fixRoot = path.join(tmpDir, "fixture-repo");
    await mkdir(path.join(fixRoot, "src"), { recursive: true });

    const boardGlb = path.join(fixRoot, "src/board.glb");
    const frame3mf = path.join(fixRoot, "src/frame.3mf");
    const wheel3mf = path.join(fixRoot, "src/wheel.3mf");
    await makeFixtureBoardGLB(boardGlb);
    // Custom 2-object 3MF (24 tris) so we can distinguish it from 12-tri box / 128-tri cylinder proxies
    await writeFile(frame3mf, makeBox3MF({ unit: "millimeter", twoObjects: true }));
    await writeFile(wheel3mf, makeBox3MF({ unit: "millimeter", twoObjects: true }));

    const makeAssembly = (allowUnknownLicense) => ({
      allowUnknownLicense,
      board: {
        source: "src/board.glb",
        license: "CC-BY-SA-4.0",
        transform: { translation_mm: [0, 20, 0], rotation_deg: [0, 180, 0], scale: 1 },
      },
      parts: [
        {
          name: "frame",
          source: "src/frame.3mf",
          license: "unknown",
          include: true,
          color: "#3b73a8",
          transform: { translation_mm: [0, 0, 0], rotation_deg: [0, 0, 0], scale: 1 },
          proxy: { box_mm: [100, 20, 100] },
        },
        {
          name: "wheel_l",
          source: "src/wheel.3mf",
          license: "unknown",
          include: true,
          color: "#2b303a",
          transform: { translation_mm: [50, 25, 0], rotation_deg: [0, 0, 0], scale: 1 },
          proxy: { cylinder_mm: [50, 10], axis: "x" },
        },
        {
          name: "wheel_r",
          source: "src/wheel.3mf",
          license: "unknown",
          include: true,
          color: "#2b303a",
          transform: { translation_mm: [-50, 25, 0], rotation_deg: [0, 0, 0], scale: 1 },
          proxy: { cylinder_mm: [50, 10], axis: "x" },
        },
      ],
      motors: {
        "xrp-motor": { gearbox_mm: [24, 22, 18], can_mm: { diameter: 24, length: 30 }, shaft_mm: { diameter: 4, length: 12 } },
        n20: { gearbox_mm: [9, 10, 12], can_mm: { diameter: 12, length: 15 }, shaft_mm: { diameter: 3, length: 10 } },
      },
    });

    const assemblyPath = path.join(fixRoot, "assembly.json");
    const connectorsPath = path.join(FIXTURES, "connectors.json");
    const pcbPath = path.join(FIXTURES, "sample.kicad_pcb");

    // Run 1: allowUnknownLicense = false -> proxies
    await writeFile(assemblyPath, JSON.stringify(makeAssembly(false)));
    const outProxy1 = path.join(tmpDir, "out-proxy-1");
    const summaryProxy1 = await buildTwinAssets({
      rootDir: fixRoot,
      outDir: outProxy1,
      assemblyPath,
      connectorsPath,
      pcbPath,
      log: false,
    });
    expect(summaryProxy1.totalTriangles).toBeLessThanOrEqual(150_000);
    expect(summaryProxy1.nodes.map((n) => n.name)).toEqual(["board", "frame", "wheel_l", "wheel_r"]);
    expect(summaryProxy1.nodes.find((n) => n.name === "frame").triangles).toBe(12);
    expect(summaryProxy1.nodes.find((n) => n.name === "wheel_l").triangles).toBe(128);

    const boardMap = JSON.parse(await readFile(path.join(outProxy1, "xrp/board-map.json"), "utf8"));
    const cJ16 = boardMap.boards["xrp-2350"].connectors.find((c) => c.ref === "J16");
    // J16 box is [10, 6, 4] mm at [-0.02, 0.003, -0.01] -> top Y = 0.003 + 0.003 = 0.006
    expect(cJ16.position).toEqual([-0.02, 0.006, -0.01]);
    expect(cJ16.pins).toEqual(["MOTOR_L_OUT+", "GPIO30/ENCODER_LA"]);

    // Determinism check (Run 2)
    const outProxy2 = path.join(tmpDir, "out-proxy-2");
    await buildTwinAssets({
      rootDir: fixRoot,
      outDir: outProxy2,
      assemblyPath,
      connectorsPath,
      pcbPath,
      log: false,
    });
    expect(await readFile(path.join(outProxy1, "xrp/xrp.glb"))).toEqual(
      await readFile(path.join(outProxy2, "xrp/xrp.glb")),
    );
    expect(await readFile(path.join(outProxy1, "xrp/board-map.json"))).toEqual(
      await readFile(path.join(outProxy2, "xrp/board-map.json")),
    );

    // Run 3: allowUnknownLicense = true -> real 3MF meshes (24 tris each)
    await writeFile(assemblyPath, JSON.stringify(makeAssembly(true)));
    const out3mf = path.join(tmpDir, "out-3mf");
    const summary3mf = await buildTwinAssets({
      rootDir: fixRoot,
      outDir: out3mf,
      assemblyPath,
      connectorsPath,
      pcbPath,
      log: false,
    });
    expect(summary3mf.nodes.find((n) => n.name === "frame").triangles).toBe(24);
    expect(summary3mf.nodes.find((n) => n.name === "wheel_l").triangles).toBe(24);

    // Side faces (#137): "-x" puts the light at the node's min x with normal [-1, 0, 0].
    const faceConnectorsPath = path.join(fixRoot, "face-connectors.json");
    await writeFile(
      faceConnectorsPath,
      JSON.stringify([
        { ref: "J16", id: "west", label: "West", kind: "io", face: "-x", boards: ["xrp-2350"] },
        { ref: "J16", id: "south", label: "South", kind: "io", face: "-z", boards: ["xrp-2350"] },
        { ref: "J16", id: "east", label: "East", kind: "io", face: "+x", boards: ["xrp-2350"] },
      ]),
    );
    const outFaces = path.join(tmpDir, "out-faces");
    await buildTwinAssets({ rootDir: fixRoot, outDir: outFaces, assemblyPath, connectorsPath: faceConnectorsPath, pcbPath, log: false });
    const faceMap = JSON.parse(await readFile(path.join(outFaces, "xrp/board-map.json"), "utf8"));
    const faceById = Object.fromEntries(faceMap.boards["xrp-2350"].connectors.map((c) => [c.id, c]));
    // J16 box is [10, 6, 4] mm centered at [-0.02, 0.003, -0.01] m.
    expect(faceById.west.normal).toEqual([-1, 0, 0]);
    expect(faceById.west.position[0]).toBeCloseTo(-0.025, 6);
    expect(faceById.east.normal).toEqual([1, 0, 0]);
    expect(faceById.east.position[0]).toBeCloseTo(-0.015, 6);
    expect(faceById.south.normal).toEqual([0, 0, -1]);
    expect(faceById.south.position[2]).toBeCloseTo(-0.012, 6);

    // Missing connector ref fails the build
    const badConnectorsPath = path.join(fixRoot, "bad-connectors.json");
    await writeFile(
      badConnectorsPath,
      JSON.stringify([{ ref: "NO_SUCH_REF", id: "x", label: "X", kind: "io", boards: ["xrp-2350"] }]),
    );
    await expect(
      buildTwinAssets({
        rootDir: fixRoot,
        outDir: path.join(tmpDir, "out-bad"),
        assemblyPath,
        connectorsPath: badConnectorsPath,
        pcbPath,
        log: false,
      }),
    ).rejects.toThrow(/NO_SUCH_REF/);
  });

  const committedGlb = path.join(REPO_ROOT, "web/public/models/xrp/xrp.glb");
  const committedMap = path.join(REPO_ROOT, "web/public/models/xrp/board-map.json");

  it.skipIf(!existsSync(committedMap))("committed board map: unit normals, edge jacks face +z, the rest face up (#137)", async () => {
    const boardMap = JSON.parse(await readFile(committedMap, "utf8"));
    for (const conn of boardMap.boards["xrp-2350"].connectors) {
      expect(Math.hypot(...conn.normal)).toBeCloseTo(1, 6);
      expect(conn.normal).toEqual(conn.id === "power" || conn.id === "usb" ? [0, 0, 1] : [0, 1, 0]);
    }
  });

  it.skipIf(!existsSync(committedGlb))("committed assets have board node, valid connectors, and <= 3 MB", async () => {
    const fileStat = await stat(committedGlb);
    expect(fileStat.size).toBeLessThanOrEqual(3 * 1024 * 1024);

    const io = new NodeIO()
      .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
      .registerDependencies({ "meshopt.decoder": MeshoptDecoder });
    const doc = await io.read(committedGlb);
    const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
    const boardNode = scene.listChildren().find((n) => n.getName() === "board");
    expect(boardNode).toBeDefined();

    // Compute board bounding box in board-local coords
    let min = [Infinity, Infinity, Infinity];
    let max = [-Infinity, -Infinity, -Infinity];
    const mul = (a, b) => {
      const o = new Array(16).fill(0);
      for (let c = 0; c < 4; c++)
        for (let r = 0; r < 4; r++)
          for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
      return o;
    };
    const visit = (node, mat) => {
      const mesh = node.getMesh();
      if (mesh) {
        for (const prim of mesh.listPrimitives()) {
          const arr = prim.getAttribute("POSITION")?.getArray();
          if (!arr) continue;
          for (let i = 0; i < arr.length; i += 3) {
            const x = mat[0] * arr[i] + mat[4] * arr[i + 1] + mat[8] * arr[i + 2] + mat[12];
            const y = mat[1] * arr[i] + mat[5] * arr[i + 1] + mat[9] * arr[i + 2] + mat[13];
            const z = mat[2] * arr[i] + mat[6] * arr[i + 1] + mat[10] * arr[i + 2] + mat[14];
            min = [Math.min(min[0], x), Math.min(min[1], y), Math.min(min[2], z)];
            max = [Math.max(max[0], x), Math.max(max[1], y), Math.max(max[2], z)];
          }
        }
      }
      for (const ch of node.listChildren()) visit(ch, mul(mat, ch.getMatrix()));
    };
    const id = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    for (const ch of boardNode.listChildren()) visit(ch, ch.getMatrix() ?? id);

    const boardMap = JSON.parse(await readFile(committedMap, "utf8"));
    const eps = 0.002;
    for (const conn of boardMap.boards["xrp-2350"].connectors) {
      expect(conn.position[0]).toBeGreaterThanOrEqual(min[0] - eps);
      expect(conn.position[0]).toBeLessThanOrEqual(max[0] + eps);
      expect(conn.position[1]).toBeGreaterThanOrEqual(min[1] - eps);
      expect(conn.position[1]).toBeLessThanOrEqual(max[1] + eps);
      expect(conn.position[2]).toBeGreaterThanOrEqual(min[2] - eps);
      expect(conn.position[2]).toBeLessThanOrEqual(max[2] + eps);
    }

    // Expansion headers: one connector per pin, exact 2.54 mm pitch, unique ids.
    const conns = boardMap.boards["xrp-2350"].connectors;
    const pinsOf = (ref) => conns.filter((c) => c.ref === ref && c.pin).sort((a, b) => Number(a.pin) - Number(b.pin));
    expect(["J4", "J5", "J6", "J7"].flatMap((r) => pinsOf(r))).toHaveLength(80);
    expect(conns.find((c) => c.id === "exp_j4_1")?.label).toBe("GPIO36 · USER_BUTTON");
    for (const ref of ["J4", "J5", "J6", "J7"]) {
      const row = pinsOf(ref);
      for (let i = 1; i < row.length; i++) {
        const d = Math.hypot(row[i].position[0] - row[i - 1].position[0], row[i].position[2] - row[i - 1].position[2]);
        expect(Math.abs(d - 0.00254)).toBeLessThanOrEqual(0.0001);
      }
    }
    expect(new Set(conns.map((c) => c.id)).size).toBe(conns.length);

    for (const motorFile of ["xrp-motor.glb", "n20.glb"]) {
      const mPath = path.join(REPO_ROOT, "web/public/models/motors", motorFile);
      expect(existsSync(mPath)).toBe(true);
      const mDoc = await io.read(mPath);
      const mScene = mDoc.getRoot().getDefaultScene() ?? mDoc.getRoot().listScenes()[0];
      const connNode = mScene.listChildren().find((n) => n.getName() === "connector");
      expect(connNode).toBeDefined();
    }
  });

  it("threemf.mjs readThreeMFGroups preserves multi-color colorgroup materials", async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02">
  <resources>
    <m:colorgroup id="2">
      <m:color color="#FF0000FF"/>
      <m:color color="#00FF00FF"/>
    </m:colorgroup>
    <object id="1" type="model" pid="2" pindex="0">
      <mesh>
        <vertices>
          <vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/><vertex x="0" y="0" z="1"/>
        </vertices>
        <triangles>
          <triangle v1="0" v2="1" v3="2"/>
          <triangle v1="0" v2="1" v3="3" pid="2" p1="1"/>
        </triangles>
      </mesh>
    </object>
  </resources>
  <build><item objectid="1"/></build>
</model>`;
    const file = path.join(tmpDir, "multicolor.3mf");
    await writeFile(file, zipSync({ "3D/3dmodel.model": new TextEncoder().encode(xml) }));
    const groups = await readThreeMFGroups(file);
    expect(groups.map((g) => g.color).sort()).toEqual(["#00FF00", "#FF0000"]);
  });
});
