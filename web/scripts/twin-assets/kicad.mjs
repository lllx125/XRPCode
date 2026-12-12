import { readFile } from "node:fs/promises";

/**
 * Tokenizes a KiCad S-expression string into parens, quoted strings, and atoms.
 * @param {string} src
 * @returns {string[]}
 */
function tokenize(src) {
  const tokens = [];
  const n = src.length;
  let i = 0;
  while (i < n) {
    const ch = src[i];
    if (ch <= " ") {
      i++;
      continue;
    }
    if (ch === "(" || ch === ")") {
      tokens.push(ch);
      i++;
      continue;
    }
    if (ch === '"') {
      let s = "";
      i++;
      while (i < n) {
        const c = src[i++];
        if (c === "\\" && i < n) {
          s += src[i++];
        } else if (c === '"') {
          break;
        } else {
          s += c;
        }
      }
      tokens.push({ str: s });
      continue;
    }
    let atom = "";
    while (i < n && src[i] > " " && src[i] !== "(" && src[i] !== ")") {
      atom += src[i++];
    }
    tokens.push(atom);
  }
  return tokens;
}

/**
 * Parses a balanced S-expression list starting at `pos` (where tokens[pos] === "(").
 * @param {Array<string | {str: string}>} tokens
 * @param {number} pos
 * @returns {[Array, number]}
 */
function parseList(tokens, pos) {
  const list = [];
  pos++; // skip "("
  while (pos < tokens.length) {
    const tok = tokens[pos];
    if (tok === ")") {
      return [list, pos + 1];
    }
    if (tok === "(") {
      const [child, nextPos] = parseList(tokens, pos);
      list.push(child);
      pos = nextPos;
    } else {
      list.push(typeof tok === "object" ? tok.str : tok);
      pos++;
    }
  }
  throw new Error("Unexpected EOF while parsing KiCad S-expression");
}

function parseSexpr(src) {
  const tokens = tokenize(src);
  if (tokens[0] !== "(") {
    throw new Error("Expected '(' at start of KiCad PCB file");
  }
  const [tree] = parseList(tokens, 0);
  return tree;
}

/**
 * Reads footprints and their pad nets from a `.kicad_pcb` file.
 * @param {string} path
 * Each pad's `at` is its absolute board position in KiCad mm (see `padBoardPosition`).
 * @returns {Promise<Map<string, {value: string, at: [number, number, number], pads: {number: string, net: string, at: [number, number]}[]}>>}
 */
export async function readFootprints(path) {
  const text = await readFile(path, "utf8");
  const root = parseSexpr(text);
  const footprints = new Map();

  for (const node of root) {
    if (!Array.isArray(node) || node[0] !== "footprint") continue;

    let ref = "";
    let value = "";
    /** @type {[number, number, number]} */
    let at = [0, 0, 0];
    const pads = [];

    for (let i = 2; i < node.length; i++) {
      const child = node[i];
      if (!Array.isArray(child)) continue;

      if (child[0] === "property") {
        if (child[1] === "Reference" && typeof child[2] === "string") {
          ref = child[2];
        } else if (child[1] === "Value" && typeof child[2] === "string") {
          value = child[2];
        }
      } else if (child[0] === "fp_text") {
        if (child[1] === "reference" && typeof child[2] === "string" && !ref) {
          ref = child[2];
        } else if (child[1] === "value" && typeof child[2] === "string" && !value) {
          value = child[2];
        }
      } else if (child[0] === "at") {
        // Footprint placement: (at x y [rotation]) in board mm, rotation in degrees.
        at = [Number(child[1]), Number(child[2]), Number(child[3] ?? 0)];
      } else if (child[0] === "pad") {
        const padNumber = String(child[1] ?? "");
        let netName = "";
        let offset = [0, 0]; // pad position relative to the footprint origin, unrotated
        for (let j = 2; j < child.length; j++) {
          const sub = child[j];
          if (!Array.isArray(sub)) continue;
          if (sub[0] === "net" && typeof sub[2] === "string") {
            netName = sub[2].replaceAll("{slash}", "/");
          } else if (sub[0] === "at") {
            offset = [Number(sub[1]), Number(sub[2])];
          }
        }
        pads.push({ number: padNumber, net: netName, offset });
      }
    }

    if (ref) {
      // Convert each pad offset to an absolute board position. The footprint's (at)
      // can appear after its pads in the file, so this runs once the node is read.
      const placed = pads.map(({ number, net, offset }) => ({
        number,
        net,
        at: padBoardPosition(at, offset),
      }));
      footprints.set(ref, { value, at, pads: placed });
    }
  }

  return footprints;
}

/**
 * Absolute board position of a pad, in KiCad millimeters.
 *
 * KiCad's y axis points down the screen and a positive footprint rotation turns
 * counter-clockwise as seen on screen, so the pad offset (x, y) is rotated by θ as
 *   x' = x cos θ + y sin θ,   y' = −x sin θ + y cos θ
 * and then added to the footprint origin.
 * @param {[number, number, number]} footprintAt  footprint (x, y, rotation in degrees)
 * @param {[number, number]} offset               pad position relative to the footprint
 * @returns {[number, number]}
 */
export function padBoardPosition(footprintAt, offset) {
  const [fx, fy, rotDeg] = footprintAt;
  const t = (rotDeg * Math.PI) / 180;
  const [x, y] = offset;
  return [fx + x * Math.cos(t) + y * Math.sin(t), fy - x * Math.sin(t) + y * Math.cos(t)];
}

/**
 * Bounding box of the board outline: every `gr_rect` / `gr_line` on the `Edge.Cuts` layer.
 * The board GLB that KiCad exports is centered on this box, so its center maps KiCad
 * coordinates to board-local coordinates.
 * @param {string} path
 * @returns {Promise<{min: [number, number], max: [number, number]}>}
 */
export async function readBoardOutline(path) {
  const root = parseSexpr(await readFile(path, "utf8"));
  const min = [Infinity, Infinity];
  const max = [-Infinity, -Infinity];
  for (const node of root) {
    if (!Array.isArray(node) || (node[0] !== "gr_rect" && node[0] !== "gr_line")) continue;
    const layer = node.find((c) => Array.isArray(c) && c[0] === "layer");
    if (!layer || layer[1] !== "Edge.Cuts") continue;
    for (const c of node) {
      if (!Array.isArray(c) || (c[0] !== "start" && c[0] !== "end")) continue;
      const x = Number(c[1]);
      const y = Number(c[2]);
      min[0] = Math.min(min[0], x);
      min[1] = Math.min(min[1], y);
      max[0] = Math.max(max[0], x);
      max[1] = Math.max(max[1], y);
    }
  }
  if (!Number.isFinite(min[0])) throw new Error(`No Edge.Cuts outline found in ${path}`);
  return { min, max };
}
