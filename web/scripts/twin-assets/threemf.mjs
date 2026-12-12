import { readFile } from "node:fs/promises";
import { unzipSync } from "fflate";
import { XMLParser } from "fast-xml-parser";

const UNIT_TO_METERS = {
  micron: 1e-6,
  millimeter: 1e-3,
  centimeter: 1e-2,
  inch: 0.0254,
  foot: 0.3048,
  meter: 1,
};

const ARRAY_TAGS = new Set([
  "object",
  "vertex",
  "triangle",
  "component",
  "item",
  "colorgroup",
  "color",
]);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  isArray: (tagName) => ARRAY_TAGS.has(tagName.split(":").pop()),
});

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

/**
 * Parses a 3MF 3x4 row-major affine matrix string into 12 numbers.
 * @param {string | undefined} str
 * @returns {number[]}
 */
function parseTransform(str) {
  if (!str) return IDENTITY;
  const nums = str.trim().split(/\s+/).map(Number);
  if (nums.length !== 12 || nums.some((n) => Number.isNaN(n))) {
    throw new Error(`Invalid 3MF transform: "${str}"`);
  }
  return nums;
}

/**
 * Multiplies two 3MF 3x4 row-major matrices: p * a * b.
 * @param {number[]} a
 * @param {number[]} b
 * @returns {number[]}
 */
function multiplyTransforms(a, b) {
  return [
    a[0] * b[0] + a[1] * b[3] + a[2] * b[6],
    a[0] * b[1] + a[1] * b[4] + a[2] * b[7],
    a[0] * b[2] + a[1] * b[5] + a[2] * b[8],

    a[3] * b[0] + a[4] * b[3] + a[5] * b[6],
    a[3] * b[1] + a[4] * b[4] + a[5] * b[7],
    a[3] * b[2] + a[4] * b[5] + a[5] * b[8],

    a[6] * b[0] + a[7] * b[3] + a[8] * b[6],
    a[6] * b[1] + a[7] * b[4] + a[8] * b[7],
    a[6] * b[2] + a[7] * b[5] + a[8] * b[8],

    a[9] * b[0] + a[10] * b[3] + a[11] * b[6] + b[9],
    a[9] * b[1] + a[10] * b[4] + a[11] * b[7] + b[10],
    a[9] * b[2] + a[10] * b[5] + a[11] * b[8] + b[11],
  ];
}

function det3x3(m) {
  return (
    m[0] * (m[4] * m[8] - m[5] * m[7]) -
    m[1] * (m[3] * m[8] - m[5] * m[6]) +
    m[2] * (m[3] * m[7] - m[4] * m[6])
  );
}

function normalizeModelPath(p) {
  return p.replace(/^\/+/, "");
}

function normalizeHexColor(c) {
  if (!c) return null;
  const clean = String(c).trim().replace(/^#/, "");
  if (clean.length < 6) return null;
  return "#" + clean.slice(0, 6).toUpperCase();
}

function parseModelXml(files, modelPath) {
  const entry = files[modelPath];
  if (!entry) {
    throw new Error(`Missing 3MF model part: ${modelPath}`);
  }
  const xml = new TextDecoder().decode(entry);
  const doc = parser.parse(xml);
  const model = doc.model;
  if (!model) {
    throw new Error(`Invalid 3MF XML in ${modelPath}: missing <model>`);
  }
  const unit = model["@_unit"] ?? "millimeter";
  const scale = UNIT_TO_METERS[unit];
  if (scale === undefined) {
    throw new Error(`Unsupported 3MF unit "${unit}" in ${modelPath}`);
  }
  const resources = model.resources ?? {};
  const colorGroups = new Map();
  for (const cg of resources["m:colorgroup"] ?? resources.colorgroup ?? []) {
    const colors = (cg["m:color"] ?? cg.color ?? []).map((c) => normalizeHexColor(c["@_color"]));
    colorGroups.set(String(cg["@_id"]), colors);
  }
  const objects = new Map();
  for (const obj of resources.object ?? []) {
    objects.set(String(obj["@_id"]), obj);
  }
  return { scale, colorGroups, objects, items: model.build?.item ?? [] };
}

function parseThreeMFInternal(bytes, groupByColor, keepObjects = null, sourceName = "3MF") {
  // Optional filter: names of the mesh objects to keep (null keeps every object).
  const keep = keepObjects ? new Set(keepObjects) : null;
  const seenNames = new Set();
  const files = unzipSync(new Uint8Array(bytes));
  const rootPath = "3D/3dmodel.model";
  const cache = new Map();

  function getModel(modelPath) {
    const norm = normalizeModelPath(modelPath);
    if (!cache.has(norm)) {
      cache.set(norm, parseModelXml(files, norm));
    }
    return cache.get(norm);
  }

  const root = getModel(rootPath);
  const buckets = new Map();

  function getBucket(colorKey) {
    const key = colorKey ?? "";
    let b = buckets.get(key);
    if (!b) {
      b = { color: colorKey, positions: [], indices: [], remap: new Map() };
      buckets.set(key, b);
    }
    return b;
  }

  function emitObject(modelPath, objectId, worldTransform) {
    const parsed = getModel(modelPath);
    const obj = parsed.objects.get(String(objectId));
    if (!obj) {
      throw new Error(`Missing object id "${objectId}" in ${modelPath}`);
    }

    if (obj["@_name"] !== undefined) seenNames.add(String(obj["@_name"]));
    // Skip mesh objects that are not in the keep list; their components (if any) are still walked.
    if (obj.mesh && (!keep || keep.has(String(obj["@_name"])))) {
      const verts = obj.mesh.vertices?.vertex ?? [];
      const tris = obj.mesh.triangles?.triangle ?? [];
      const m = worldTransform;
      const scale = parsed.scale;

      const defaultPid = obj["@_pid"] !== undefined ? String(obj["@_pid"]) : null;
      const defaultPindex = obj["@_pindex"] !== undefined ? Number(obj["@_pindex"]) : 0;
      const defaultColor =
        groupByColor && defaultPid
          ? (parsed.colorGroups.get(defaultPid)?.[defaultPindex] ?? null)
          : null;

      const flip = det3x3(m) < 0;

      if (!groupByColor) {
        const b = getBucket(null);
        const baseVertex = b.positions.length / 3;
        for (const v of verts) {
          const x = Number(v["@_x"]);
          const y = Number(v["@_y"]);
          const z = Number(v["@_z"]);
          b.positions.push(
            (x * m[0] + y * m[3] + z * m[6] + m[9]) * scale,
            (x * m[1] + y * m[4] + z * m[7] + m[10]) * scale,
            (x * m[2] + y * m[5] + z * m[8] + m[11]) * scale,
          );
        }
        for (const t of tris) {
          const i0 = baseVertex + Number(t["@_v1"]);
          const i1 = baseVertex + Number(t["@_v2"]);
          const i2 = baseVertex + Number(t["@_v3"]);
          if (flip) {
            b.indices.push(i0, i2, i1);
          } else {
            b.indices.push(i0, i1, i2);
          }
        }
      } else {
        // Transform vertices once per object instance, then map into per-color buckets
        const xformed = new Array(verts.length);
        for (let vi = 0; vi < verts.length; vi++) {
          const v = verts[vi];
          const x = Number(v["@_x"]);
          const y = Number(v["@_y"]);
          const z = Number(v["@_z"]);
          xformed[vi] = [
            (x * m[0] + y * m[3] + z * m[6] + m[9]) * scale,
            (x * m[1] + y * m[4] + z * m[7] + m[10]) * scale,
            (x * m[2] + y * m[5] + z * m[8] + m[11]) * scale,
          ];
        }
        const instanceTag = Symbol();
        for (const t of tris) {
          let triColor = defaultColor;
          if (t["@_pid"] !== undefined && t["@_p1"] !== undefined) {
            const pid = String(t["@_pid"]);
            const p1 = Number(t["@_p1"]);
            triColor = parsed.colorGroups.get(pid)?.[p1] ?? defaultColor;
          }
          const b = getBucket(triColor);
          if (b.lastInstance !== instanceTag) {
            b.lastInstance = instanceTag;
            b.remap.clear();
          }
          const addVert = (origIdx) => {
            let mapped = b.remap.get(origIdx);
            if (mapped === undefined) {
              mapped = b.positions.length / 3;
              b.remap.set(origIdx, mapped);
              const p = xformed[origIdx];
              b.positions.push(p[0], p[1], p[2]);
            }
            return mapped;
          };
          const i0 = addVert(Number(t["@_v1"]));
          const i1 = addVert(Number(t["@_v2"]));
          const i2 = addVert(Number(t["@_v3"]));
          if (flip) {
            b.indices.push(i0, i2, i1);
          } else {
            b.indices.push(i0, i1, i2);
          }
        }
      }
    }

    for (const comp of obj.components?.component ?? []) {
      const compPath = comp["@_p:path"] ?? comp["@_path"] ?? modelPath;
      const compTransform = parseTransform(comp["@_transform"]);
      const nextTransform = multiplyTransforms(compTransform, worldTransform);
      emitObject(compPath, comp["@_objectid"], nextTransform);
    }
  }

  for (const item of root.items) {
    const itemTransform = parseTransform(item["@_transform"]);
    emitObject(rootPath, item["@_objectid"], itemTransform);
  }

  // Every requested object must exist, so a typo in assembly.json fails the build.
  for (const name of keep ?? []) {
    if (!seenNames.has(name)) throw new Error(`Unknown 3MF object "${name}" in ${sourceName}`);
  }

  return Array.from(buckets.values()).map((b) => ({
    color: b.color,
    positions: new Float32Array(b.positions),
    indices: new Uint32Array(b.indices),
  }));
}

/**
 * Reads a 3MF archive and merges all build items into one indexed mesh in meters.
 * @param {string} path
 * @param {{objects?: string[]}} [options] `objects`: keep only the mesh objects with these names.
 * @returns {Promise<{positions: Float32Array, indices: Uint32Array}>}
 */
export async function readThreeMF(path, options = {}) {
  const bytes = await readFile(path);
  const [single] = parseThreeMFInternal(bytes, false, options.objects ?? null, path);
  return single ?? { positions: new Float32Array(0), indices: new Uint32Array(0) };
}

/**
 * Reads a 3MF archive and groups triangles by resolved `<m:colorgroup>` hex color.
 * @param {string} path
 * @returns {Promise<{color: string | null, positions: Float32Array, indices: Uint32Array}[]>}
 */
export async function readThreeMFGroups(path) {
  const bytes = await readFile(path);
  return parseThreeMFInternal(bytes, true);
}
