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
 * @returns {Promise<Map<string, {value: string, pads: {number: string, net: string}[]}>>}
 */
export async function readFootprints(path) {
  const text = await readFile(path, "utf8");
  const root = parseSexpr(text);
  const footprints = new Map();

  for (const node of root) {
    if (!Array.isArray(node) || node[0] !== "footprint") continue;

    let ref = "";
    let value = "";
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
      } else if (child[0] === "pad") {
        const padNumber = String(child[1] ?? "");
        let netName = "";
        for (let j = 2; j < child.length; j++) {
          const sub = child[j];
          if (Array.isArray(sub) && sub[0] === "net" && typeof sub[2] === "string") {
            netName = sub[2].replaceAll("{slash}", "/");
            break;
          }
        }
        pads.push({ number: padNumber, net: netName });
      }
    }

    if (ref) {
      footprints.set(ref, { value, pads });
    }
  }

  return footprints;
}
