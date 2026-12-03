// File format of `/control_panel.json` and its validation (see specs/control-panel.md).
import { AXES, isAxis, isInputName, type InputName } from "./inputs";

/** Largest accepted panel file (bytes). */
export const MAX_LAYOUT_BYTES = 8 * 1024;
const DEFAULT_GRID: [number, number] = [12, 6];

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type JoystickWidget = Box & { type: "joystick"; axes: [InputName, InputName]; label?: string };
export type ButtonWidget = Box & { type: "button"; input: InputName; label?: string; mode?: "hold" | "toggle"; color?: string };
export type SliderWidget = Box & {
  type: "slider";
  input: InputName;
  label?: string;
  orientation?: "horizontal" | "vertical";
  spring?: boolean;
};
export type DpadWidget = Box & { type: "dpad"; inputs?: [InputName, InputName, InputName, InputName] };
export type LabelWidget = Box & { type: "label"; text: string };
export type AbxyWidget = Box & { type: "abxy" };
export type Widget = JoystickWidget | ButtonWidget | SliderWidget | DpadWidget | LabelWidget | AbxyWidget;

export type KeyBinding = InputName | { input: InputName; value: number };

export interface PanelLayout {
  version: 1;
  title?: string;
  grid: [number, number];
  widgets: Widget[];
  keys?: Record<string, KeyBinding>;
}

/** Fields each widget type accepts besides the box; anything else is a warning. */
const FIELDS: Record<string, string[]> = {
  joystick: ["axes", "label"],
  button: ["input", "label", "mode", "color"],
  slider: ["input", "label", "orientation", "spring"],
  dpad: ["inputs"],
  label: ["text"],
  abxy: [],
};
const BOX = ["type", "x", "y", "w", "h"];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Throws a `string` message prefixed with the widget index. */
class LayoutError {
  constructor(public message: string) {}
}

/** Reads an input name field or throws. */
function inputField(w: Obj, field: string, where: string, axisOnly = false): InputName {
  const v = w[field];
  if (!isInputName(v)) throw new LayoutError(`${where}: unknown input "${String(v)}" in "${field}"`);
  if (axisOnly && !isAxis(v)) throw new LayoutError(`${where}: "${field}" must be an axis (${AXES.join(", ")}), got ${v}`);
  return v;
}

/** Validates one widget; returns it (known fields only) or throws a `LayoutError`. */
function parseWidget(raw: unknown, i: number, cols: number, rows: number, warnings: string[]): Widget | null {
  const where = `widgets[${i}]`;
  if (!isObj(raw)) throw new LayoutError(`${where}: must be an object`);
  const type = raw.type;
  if (type === "readout") {
    // Reserved for the Dashboard (issue #21): skipped with a warning.
    warnings.push(`${where}: "readout" widgets are not supported yet and were skipped`);
    return null;
  }
  if (typeof type !== "string" || !(type in FIELDS)) throw new LayoutError(`${where}: unknown widget type "${String(type)}"`);

  // Grid box: integers inside the grid.
  for (const f of ["x", "y", "w", "h"]) {
    if (!Number.isInteger(raw[f])) throw new LayoutError(`${where}: "${f}" must be an integer`);
  }
  const { x, y, w, h } = raw as unknown as Box;
  if (x < 0 || y < 0 || w < 1 || h < 1 || x + w > cols || y + h > rows) {
    throw new LayoutError(`${where}: widget (${x},${y},${w},${h}) is outside the ${cols}x${rows} grid`);
  }
  for (const key of Object.keys(raw)) {
    if (!BOX.includes(key) && !FIELDS[type].includes(key)) warnings.push(`${where}: unknown field "${key}" ignored`);
  }

  const box = { x, y, w, h };
  const label = typeof raw.label === "string" ? raw.label : undefined;
  switch (type) {
    case "joystick": {
      const a = raw.axes;
      if (!Array.isArray(a) || a.length !== 2) throw new LayoutError(`${where}: "axes" must be [x, y]`);
      const axes = [inputField({ a: a[0] }, "a", where, true), inputField({ a: a[1] }, "a", where, true)] as [InputName, InputName];
      return { type, ...box, axes, ...(label !== undefined && { label }) };
    }
    case "button": {
      const input = inputField(raw, "input", where);
      if (raw.mode !== undefined && raw.mode !== "hold" && raw.mode !== "toggle") {
        throw new LayoutError(`${where}: "mode" must be "hold" or "toggle"`);
      }
      return {
        type, ...box, input,
        ...(label !== undefined && { label }),
        ...(raw.mode !== undefined && { mode: raw.mode }),
        ...(typeof raw.color === "string" && { color: raw.color }),
      };
    }
    case "slider": {
      const input = inputField(raw, "input", where, true);
      if (raw.orientation !== undefined && raw.orientation !== "horizontal" && raw.orientation !== "vertical") {
        throw new LayoutError(`${where}: "orientation" must be "horizontal" or "vertical"`);
      }
      return {
        type, ...box, input,
        ...(label !== undefined && { label }),
        ...(raw.orientation !== undefined && { orientation: raw.orientation }),
        ...(typeof raw.spring === "boolean" && { spring: raw.spring }),
      };
    }
    case "dpad": {
      if (raw.inputs === undefined) return { type, ...box };
      const a = raw.inputs;
      if (!Array.isArray(a) || a.length !== 4) throw new LayoutError(`${where}: "inputs" must be [up, down, left, right]`);
      const inputs = a.map((n) => inputField({ a: n }, "a", where)) as [InputName, InputName, InputName, InputName];
      return { type, ...box, inputs };
    }
    case "label": {
      if (typeof raw.text !== "string") throw new LayoutError(`${where}: "text" must be a string`);
      if (raw.text.length > 80) throw new LayoutError(`${where}: "text" is longer than 80 characters`);
      return { type, ...box, text: raw.text };
    }
    default:
      return { type: "abxy", ...box };
  }
}

/** Parses the optional `keys` map. */
function parseKeys(raw: unknown): Record<string, KeyBinding> {
  if (!isObj(raw)) throw new LayoutError(`keys: must be an object`);
  const out: Record<string, KeyBinding> = {};
  for (const [code, b] of Object.entries(raw)) {
    if (typeof b === "string" && isInputName(b)) out[code] = b;
    else if (isObj(b) && isInputName(b.input) && typeof b.value === "number") out[code] = { input: b.input, value: b.value };
    else throw new LayoutError(`keys.${code}: must be an input name or {input, value}`);
  }
  return out;
}

/** Parses and validates the text of a panel file. */
export function parseLayout(text: string): { layout: PanelLayout; warnings: string[] } | { error: string } {
  if (new TextEncoder().encode(text).length > MAX_LAYOUT_BYTES) {
    return { error: `The panel file is larger than ${MAX_LAYOUT_BYTES / 1024} KB` };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { error: "Invalid JSON: " + (e as Error).message };
  }
  const warnings: string[] = [];
  try {
    if (!isObj(raw)) throw new LayoutError("The panel file must be a JSON object");
    if (raw.version !== 1) throw new LayoutError(`Unsupported "version" ${JSON.stringify(raw.version)} (expected 1)`);

    let grid = DEFAULT_GRID;
    if (raw.grid !== undefined) {
      const g = raw.grid;
      if (!Array.isArray(g) || g.length !== 2 || !g.every(Number.isInteger)) throw new LayoutError(`"grid" must be [cols, rows]`);
      if (g[0] < 4 || g[0] > 24 || g[1] < 3 || g[1] > 16) throw new LayoutError(`"grid" must have 4-24 columns and 3-16 rows`);
      grid = [g[0], g[1]];
    }
    if (!Array.isArray(raw.widgets)) throw new LayoutError(`"widgets" must be an array`);

    const widgets: Widget[] = [];
    raw.widgets.forEach((w, i) => {
      const parsed = parseWidget(w, i, grid[0], grid[1], warnings);
      if (parsed) widgets.push(parsed);
    });

    // Overlaps are only a warning.
    for (let a = 0; a < widgets.length; a++) {
      for (let b = a + 1; b < widgets.length; b++) {
        const p = widgets[a], q = widgets[b];
        if (p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h) {
          warnings.push(`${p.type} #${a} and ${q.type} #${b} overlap`);
        }
      }
    }
    for (const key of Object.keys(raw)) {
      if (!["version", "title", "grid", "widgets", "keys"].includes(key)) warnings.push(`unknown field "${key}" ignored`);
    }

    const layout: PanelLayout = {
      version: 1,
      ...(typeof raw.title === "string" && { title: raw.title }),
      grid,
      widgets,
      ...(raw.keys !== undefined && { keys: parseKeys(raw.keys) }),
    };
    return { layout, warnings };
  } catch (e) {
    if (e instanceof LayoutError) return { error: e.message };
    throw e;
  }
}

/** Input names a layout can reach (used by tests and the keyboard legend). */
export function layoutInputs(layout: PanelLayout): Set<InputName> {
  const set = new Set<InputName>();
  for (const w of layout.widgets) {
    if (w.type === "joystick") w.axes.forEach((a) => set.add(a));
    else if (w.type === "button" || w.type === "slider") set.add(w.input);
    else if (w.type === "dpad") (w.inputs ?? ["DPAD_UP", "DPAD_DN", "DPAD_L", "DPAD_R"]).forEach((a) => set.add(a));
    else if (w.type === "abxy") ["BUTTON_A", "BUTTON_B", "BUTTON_X", "BUTTON_Y"].forEach((a) => set.add(a as InputName));
  }
  return set;
}
