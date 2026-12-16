// Runs `convertModel` directly (the worker file only wraps it).
import { describe, expect, it } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { Document, WebIO } from "@gltf-transform/core";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "meshoptimizer";
import { convertModel } from "@/twin/model-import.worker";

/** Binary STL of a flat grid with `n * n * 2` triangles. */
function gridStl(n: number): ArrayBuffer {
  const tris = n * n * 2;
  const buf = new ArrayBuffer(84 + tris * 50);
  const dv = new DataView(buf);
  dv.setUint32(80, tris, true);
  let o = 84;
  const tri = (pts: number[][]) => {
    o += 12; // normal (zero)
    for (const p of pts) for (const c of p) { dv.setFloat32(o, c, true); o += 4; }
    o += 2;
  };
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      tri([[i, j, 0], [i + 1, j, 0], [i, j + 1, 0]]);
      tri([[i + 1, j, 0], [i + 1, j + 1, 0], [i, j + 1, 0]]);
    }
  return buf;
}

const THREEMF_MODEL = `<?xml version="1.0"?>
<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
 <resources><object id="1" type="model"><mesh>
  <vertices><vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/><vertex x="0" y="10" z="0"/><vertex x="0" y="0" z="10"/></vertices>
  <triangles><triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="1" v3="3"/><triangle v1="1" v2="2" v3="3"/><triangle v1="0" v2="3" v3="2"/></triangles>
 </mesh></object></resources>
 <build><item objectid="1"/></build></model>`;

async function reload(glb: Uint8Array) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const copy = glb.slice().buffer as ArrayBuffer;
  return new Promise<any>((res, rej) => loader.parse(copy, "", res, rej));
}

/** Parses the GLB JSON chunk to read `extensionsUsed`. */
function glbJson(glb: Uint8Array) {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const len = dv.getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + len)));
}

describe("convertModel", () => {
  it("converts an STL to a meshopt-compressed GLB that GLTFLoader can read", async () => {
    const r = await convertModel("part.stl", gridStl(4));
    expect(r.trianglesAfter).toBeGreaterThan(0);
    expect(glbJson(r.glb).extensionsUsed).toContain("EXT_meshopt_compression");
    const g = await reload(r.glb);
    expect(g.scene).toBeTruthy();
  });

  it("converts a 3MF", async () => {
    const zip = zipSync({
      "[Content_Types].xml": strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'),
      "_rels/.rels": strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
      "3D/3dmodel.model": strToU8(THREEMF_MODEL),
    });
    const r = await convertModel("part.3mf", zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer);
    expect(r.trianglesAfter).toBe(4);
    expect(glbJson(r.glb).extensionsUsed).toContain("EXT_meshopt_compression");
  });

  it("simplifies a 200 000-triangle mesh to at most 150 000 triangles", async () => {
    const r = await convertModel("big.stl", gridStl(317)); // 200 978 triangles
    expect(r.trianglesBefore).toBeGreaterThan(200_000);
    expect(r.trianglesAfter).toBeLessThanOrEqual(150_000);
  }, 60_000);

  it("shrinks to fit maxBytes (#141) and refuses when even 2 000 triangles do not fit", async () => {
    const data = gridStl(317); // 200 978 triangles
    const r = await convertModel("big.stl", data.slice(0), undefined, { maxBytes: 200_000 });
    expect(r.glb.length).toBeLessThanOrEqual(200_000);
    expect(r.trianglesAfter).toBeLessThan(150_000);
    await expect(convertModel("big.stl", data.slice(0), undefined, { maxBytes: 1_000 })).rejects.toThrow(/too large for the robot/);
  }, 120_000);

  it("keeps the node count of a two-node GLB", async () => {
    const doc = new Document();
    const buf = doc.createBuffer();
    const scene = doc.createScene();
    for (const name of ["a", "b"]) {
      const pos = doc.createAccessor().setType("VEC3").setBuffer(buf).setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]));
      const prim = doc.createPrimitive().setAttribute("POSITION", pos);
      const node = doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)).setTranslation([name === "a" ? 0 : 2, 0, 0]);
      scene.addChild(node);
    }
    const glb = await new WebIO().writeBinary(doc);
    const r = await convertModel("two.glb", glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer);
    const g = await reload(r.glb);
    const names: string[] = [];
    g.scene.traverse((o: any) => o.isMesh && names.push(o.name));
    expect(names.length).toBe(2);
  });

  it("refuses an unsupported extension", async () => {
    await expect(convertModel("model.fbx", new ArrayBuffer(8))).rejects.toThrow(/Unsupported/);
  });
});
