import { Document } from "@gltf-transform/core";

function createMaterial(doc, colorHex, metallic = 0.0, roughness = 0.75) {
  const hex = colorHex.replace("#", "");
  const r = parseInt(hex.slice(0, 2), 16) / 255;
  const g = parseInt(hex.slice(2, 4), 16) / 255;
  const b = parseInt(hex.slice(4, 6), 16) / 255;
  // Convert sRGB hex to linear color factor
  const toLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return doc
    .createMaterial()
    .setBaseColorFactor([toLin(r), toLin(g), toLin(b), 1.0])
    .setMetallicFactor(metallic)
    .setRoughnessFactor(roughness);
}

/**
 * Builds an indexed box mesh centered at origin from millimeter dimensions.
 * @param {Document} doc
 * @param {[number, number, number]} sizeMm
 * @param {import("@gltf-transform/core").Material} [material]
 */
export function boxMesh(doc, sizeMm, material = null) {
  const hx = (sizeMm[0] * 0.001) / 2;
  const hy = (sizeMm[1] * 0.001) / 2;
  const hz = (sizeMm[2] * 0.001) / 2;

  const faces = [
    { n: [1, 0, 0], v: [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]] },
    { n: [-1, 0, 0], v: [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]] },
    { n: [0, 1, 0], v: [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]] },
    { n: [0, -1, 0], v: [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]] },
    { n: [0, 0, 1], v: [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]] },
    { n: [0, 0, -1], v: [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]] },
  ];

  const positions = new Float32Array(24 * 3);
  const normals = new Float32Array(24 * 3);
  const indices = new Uint16Array(36);

  for (let f = 0; f < 6; f++) {
    const face = faces[f];
    const base = f * 4;
    for (let k = 0; k < 4; k++) {
      const vi = (base + k) * 3;
      positions[vi] = face.v[k][0];
      positions[vi + 1] = face.v[k][1];
      positions[vi + 2] = face.v[k][2];
      normals[vi] = face.n[0];
      normals[vi + 1] = face.n[1];
      normals[vi + 2] = face.n[2];
    }
    const ii = f * 6;
    indices[ii] = base;
    indices[ii + 1] = base + 1;
    indices[ii + 2] = base + 2;
    indices[ii + 3] = base;
    indices[ii + 4] = base + 2;
    indices[ii + 5] = base + 3;
  }

  const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
  const posAcc = doc.createAccessor().setBuffer(buffer).setType("VEC3").setArray(positions);
  const normAcc = doc.createAccessor().setBuffer(buffer).setType("VEC3").setArray(normals);
  const idxAcc = doc.createAccessor().setBuffer(buffer).setType("SCALAR").setArray(indices);
  const prim = doc
    .createPrimitive()
    .setAttribute("POSITION", posAcc)
    .setAttribute("NORMAL", normAcc)
    .setIndices(idxAcc);
  if (material) prim.setMaterial(material);
  return doc.createMesh().addPrimitive(prim);
}

/**
 * Builds an indexed cylinder mesh centered at origin along `axis`.
 * @param {Document} doc
 * @param {number} diameterMm
 * @param {number} lengthMm
 * @param {"x" | "y" | "z"} axis
 * @param {number} [segments=32]
 * @param {import("@gltf-transform/core").Material} [material]
 */
export function cylinderMesh(doc, diameterMm, lengthMm, axis = "y", segments = 32, material = null) {
  const r = (diameterMm * 0.001) / 2;
  const h = (lengthMm * 0.001) / 2;

  const pos = [];
  const norm = [];
  const idx = [];

  const mapVec = (x, y, z) => {
    if (axis === "x") return [y, z, x];
    if (axis === "z") return [x, z, y];
    return [x, y, z];
  };

  // Side ring vertices
  const sideStart = 0;
  for (let i = 0; i <= segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    const ct = Math.cos(theta);
    const st = Math.sin(theta);
    const nx = ct;
    const nz = st;

    const pTop = mapVec(r * ct, h, r * st);
    const pBot = mapVec(r * ct, -h, r * st);
    const nVec = mapVec(nx, 0, nz);

    pos.push(...pTop, ...pBot);
    norm.push(...nVec, ...nVec);
  }

  for (let i = 0; i < segments; i++) {
    const a = sideStart + i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    if (axis === "z") {
      idx.push(a, c, b, b, c, d);
    } else {
      idx.push(a, b, c, b, d, c);
    }
  }

  // Caps
  for (const sign of [1, -1]) {
    const centerIdx = pos.length / 3;
    pos.push(...mapVec(0, sign * h, 0));
    norm.push(...mapVec(0, sign, 0));
    const ringStart = pos.length / 3;
    for (let i = 0; i <= segments; i++) {
      const theta = (i / segments) * Math.PI * 2;
      pos.push(...mapVec(r * Math.cos(theta), sign * h, r * Math.sin(theta)));
      norm.push(...mapVec(0, sign, 0));
    }
    for (let i = 0; i < segments; i++) {
      const p1 = ringStart + i;
      const p2 = ringStart + i + 1;
      const flip = (sign < 0) !== (axis === "z");
      if (flip) {
        idx.push(centerIdx, p1, p2);
      } else {
        idx.push(centerIdx, p2, p1);
      }
    }
  }

  const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
  const posAcc = doc.createAccessor().setBuffer(buffer).setType("VEC3").setArray(new Float32Array(pos));
  const normAcc = doc.createAccessor().setBuffer(buffer).setType("VEC3").setArray(new Float32Array(norm));
  const idxAcc = doc.createAccessor().setBuffer(buffer).setType("SCALAR").setArray(new Uint16Array(idx));
  const prim = doc
    .createPrimitive()
    .setAttribute("POSITION", posAcc)
    .setAttribute("NORMAL", normAcc)
    .setIndices(idxAcc);
  if (material) prim.setMaterial(material);
  return doc.createMesh().addPrimitive(prim);
}

/**
 * Builds a motor Document with origin at shaft base, shaft along +X,
 * and an empty `connector` node at the back of the motor can.
 * @param {{gearbox_mm: [number, number, number], can_mm: {diameter: number, length: number}, shaft_mm: {diameter: number, length: number}, colors?: {gearbox?: string, can?: string, shaft?: string}}} spec
 * @returns {Document}
 */
export function motorDocument(spec) {
  const doc = new Document();
  doc.getRoot().getAsset().generator = "XRPCode build-twin-assets";
  const scene = doc.createScene("Scene");

  const [gbLen, gbH, gbW] = spec.gearbox_mm;
  const canD = spec.can_mm.diameter;
  const canL = spec.can_mm.length;
  const shaftD = spec.shaft_mm.diameter;
  const shaftL = spec.shaft_mm.length;

  const gbMat = createMaterial(doc, spec.colors?.gearbox ?? "#d4a64a", 0.7, 0.45);
  const canMat = createMaterial(doc, spec.colors?.can ?? "#9ba3ae", 0.85, 0.35);
  const shaftMat = createMaterial(doc, spec.colors?.shaft ?? "#cfd6df", 0.9, 0.25);

  const shaftNode = doc
    .createNode("shaft")
    .setMesh(cylinderMesh(doc, shaftD, shaftL, "x", 24, shaftMat))
    .setTranslation([(shaftL * 0.001) / 2, 0, 0]);

  const gearboxNode = doc
    .createNode("gearbox")
    .setMesh(boxMesh(doc, [gbLen, gbH, gbW], gbMat))
    .setTranslation([-(gbLen * 0.001) / 2, 0, 0]);

  const canNode = doc
    .createNode("can")
    .setMesh(cylinderMesh(doc, canD, canL, "x", 24, canMat))
    .setTranslation([-((gbLen + canL / 2) * 0.001), 0, 0]);

  const connectorNode = doc
    .createNode("connector")
    .setTranslation([-((gbLen + canL) * 0.001), 0, 0]);

  scene.addChild(shaftNode).addChild(gearboxNode).addChild(canNode).addChild(connectorNode);
  return doc;
}
