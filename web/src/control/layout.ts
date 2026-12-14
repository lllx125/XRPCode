// File format of every panel file (`/panels/<name>.json`, legacy `/control_panel.json`) and its
// validation (see specs/control-panel.md).
import { AXES, isAxis, isInputName, isNamedInput, isValidNamedInput, type InputName, type InputRef, type NamedInput } from "./inputs";

/** Largest accepted panel file (bytes). */
export const MAX_LAYOUT_BYTES = 8 * 1024;
const DEFAULT_GRID: [number, number] = [12, 6];

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Icons a button can show (issue #97); the widget maps each to the lucide icon of the same name. */
export const BUTTON_ICONS = [
  "lightbulb", "zap", "power", "play", "square", "circle",
  "arrow-up", "arrow-down", "arrow-left", "arrow-right",
  "rotate-cw", "rotate-ccw", "hand", "volume-2", "star",
] as const;
export type ButtonIcon = (typeof BUTTON_ICONS)[number];

export type JoystickWidget = Box & { type: "joystick"; axes: [InputRef, InputRef]; label?: string };
export type ButtonWidget = Box & {
  type: "button";
  input: InputRef;
  label?: string;
  mode?: "hold" | "toggle";
  color?: string;
  icon?: ButtonIcon;
};
export type SliderWidget = Box & {
  type: "slider";
  input: InputRef;
  label?: string;
  /** Value range; only for named inputs (default [-1, 1]). */
  range?: [number, number];
  orientation?: "horizontal" | "vertical";
  spring?: boolean;
};
export type DpadWidget = Box & { type: "dpad"; inputs?: [InputRef, InputRef, InputRef, InputRef] };
export type LabelWidget = Box & { type: "label"; text: string };
export type AbxyWidget = Box & { type: "abxy" };
export type Widget = JoystickWidget | ButtonWidget | SliderWidget | DpadWidget | LabelWidget | AbxyWidget;

export type KeyBinding = InputRef | { input: InputRef; value: number };

export interface PanelLayout {
  version: 1;
  title?: string;
  grid: [number, number];
  widgets: Widget[];
  keys?: Record<string, KeyBinding>;
  /** Physical gamepad controls (`"buttons[n]"`, `"axes[n]"`) routed to inputs (issue #97). */
  gamepad?: Record<string, InputRef>;
}

/** Fields each widget type accepts besides the box; anything else is a warning. */
const FIELDS: Record<string, string[]> = {
  joystick: ["axes", "label"],
  button: ["input", "label", "mode", "color", "icon"],
  slider: ["input", "label", "range", "orientation", "spring"],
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

/**
 * Checks one input reference: a standard input name or a named input (`"$name"`).
 * `axisOnly` restricts standard inputs to the four axes (named inputs are always allowed).
 * Throws a `LayoutError` that names the field.
 */
function checkRef(v: unknown, where: string, field: string, axisOnly = false): InputRef {
  if (isNamedInput(v)) {
    if (!isValidNamedInput(v)) throw new LayoutError(`${where}: invalid named input "${v}" in "${field}" (use $ then letters, digits or _, at most 31 characters, not starting with a digit)`);
    return v;
  }
  if (!isInputName(v)) throw new LayoutError(`${where}: unknown input "${String(v)}" in "${field}"`);
  if (axisOnly && !isAxis(v)) throw new LayoutError(`${where}: "${field}" must be an axis (${AXES.join(", ")}) or a $named input, got ${v}`);
  return v;
}

/** Reads an input field of a widget or throws. */
function inputField(w: Obj, field: string, where: string, axisOnly = false): InputRef {
  return checkRef(w[field], where, field, axisOnly);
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
      const axes: [InputRef, InputRef] = [checkRef(a[0], where, "axes", true), checkRef(a[1], where, "axes", true)];
      return { type, ...box, axes, ...(label !== undefined && { label }) };
    }
    case "button": {
      const input = inputField(raw, "input", where);
      if (raw.mode !== undefined && raw.mode !== "hold" && raw.mode !== "toggle") {
        throw new LayoutError(`${where}: "mode" must be "hold" or "toggle"`);
      }
      // An unknown icon is only a warning: the button is shown without it.
      let icon: ButtonIcon | undefined;
      if (raw.icon !== undefined) {
        if ((BUTTON_ICONS as readonly unknown[]).includes(raw.icon)) icon = raw.icon as ButtonIcon;
        else warnings.push(`${where}: unknown icon "${String(raw.icon)}" ignored`);
      }
      return {
        type, ...box, input,
        ...(label !== undefined && { label }),
        ...(raw.mode !== undefined && { mode: raw.mode }),
        ...(typeof raw.color === "string" && { color: raw.color }),
        ...(icon !== undefined && { icon }),
      };
    }
    case "slider": {
      const input = inputField(raw, "input", where, true);
      if (raw.orientation !== undefined && raw.orientation !== "horizontal" && raw.orientation !== "vertical") {
        throw new LayoutError(`${where}: "orientation" must be "horizontal" or "vertical"`);
      }
      // `range` only makes sense for named inputs: standard axes are always [-1, 1].
      let range: [number, number] | undefined;
      if (raw.range !== undefined) {
        if (!isNamedInput(input)) throw new LayoutError(`${where}: "range" is only allowed for $named inputs`);
        const r = raw.range;
        if (!Array.isArray(r) || r.length !== 2 || !r.every((n) => typeof n === "number" && Number.isFinite(n))) {
          throw new LayoutError(`${where}: "range" must be [min, max]`);
        }
        if (r[0] >= r[1]) throw new LayoutError(`${where}: "range" needs min < max`);
        range = [r[0], r[1]];
      }
      return {
        type, ...box, input,
        ...(label !== undefined && { label }),
        ...(range !== undefined && { range }),
        ...(raw.orientation !== undefined && { orientation: raw.orientation }),
        ...(typeof raw.spring === "boolean" && { spring: raw.spring }),
      };
    }
    case "dpad": {
      if (raw.inputs === undefined) return { type, ...box };
      const a = raw.inputs;
      if (!Array.isArray(a) || a.length !== 4) throw new LayoutError(`${where}: "inputs" must be [up, down, left, right]`);
      const inputs = a.map((n) => checkRef(n, where, "inputs")) as [InputRef, InputRef, InputRef, InputRef];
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
    const where = `keys.${code}`;
    if (typeof b === "string") out[code] = checkRef(b, where, "input");
    else if (isObj(b) && typeof b.value === "number") out[code] = { input: checkRef(b.input, where, "input"), value: b.value };
    else throw new LayoutError(`${where}: must be an input name, a $named input or {input, value}`);
  }
  return out;
}

/** Highest physical button / axis index of the standard mapping that can be remapped. */
const MAX_GAMEPAD_BUTTON = 16;
const MAX_GAMEPAD_AXIS = 3;

/** Parses the optional `gamepad` map (`"buttons[n]"` / `"axes[n]"` -> input). */
function parseGamepadMap(raw: unknown): Record<string, InputRef> {
  if (!isObj(raw)) throw new LayoutError(`gamepad: must be an object`);
  const out: Record<string, InputRef> = {};
  for (const [key, target] of Object.entries(raw)) {
    const where = `gamepad.${key}`;
    const m = /^(buttons|axes)\[(\d+)\]$/.exec(key);
    if (!m) throw new LayoutError(`${where}: key must be "buttons[0-${MAX_GAMEPAD_BUTTON}]" or "axes[0-${MAX_GAMEPAD_AXIS}]"`);
    const n = Number(m[2]);
    if (n > (m[1] === "buttons" ? MAX_GAMEPAD_BUTTON : MAX_GAMEPAD_AXIS)) {
      throw new LayoutError(`${where}: index out of range (buttons 0-${MAX_GAMEPAD_BUTTON}, axes 0-${MAX_GAMEPAD_AXIS})`);
    }
    // An axis control carries [-1, 1]: it may only drive an axis or a named input.
    out[key] = checkRef(target, where, "target", m[1] === "axes");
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
      if (!["version", "title", "grid", "widgets", "keys", "gamepad"].includes(key)) warnings.push(`unknown field "${key}" ignored`);
    }

    const layout: PanelLayout = {
      version: 1,
      ...(typeof raw.title === "string" && { title: raw.title }),
      grid,
      widgets,
      ...(raw.keys !== undefined && { keys: parseKeys(raw.keys) }),
      ...(raw.gamepad !== undefined && { gamepad: parseGamepadMap(raw.gamepad) }),
    };
    return { layout, warnings };
  } catch (e) {
    if (e instanceof LayoutError) return { error: e.message };
    throw e;
  }
}

/** Standard input names a layout can reach (named inputs excluded; used by tests). */
export function layoutInputs(layout: PanelLayout): Set<InputName> {
  const set = new Set<InputName>();
  for (const w of layout.widgets) {
    for (const ref of widgetInputs(w)) if (!isNamedInput(ref)) set.add(ref);
  }
  return set;
}

/** Every input reference of one widget (standard or named). */
function widgetInputs(w: Widget): InputRef[] {
  switch (w.type) {
    case "joystick": return w.axes;
    case "button":
    case "slider": return [w.input];
    case "dpad": return w.inputs ?? ["DPAD_UP", "DPAD_DN", "DPAD_L", "DPAD_R"];
    case "abxy": return ["BUTTON_A", "BUTTON_B", "BUTTON_X", "BUTTON_Y"];
    default: return [];
  }
}

/** The rest value of a named slider: `0` when it lies in `range`, else `min` (default range [-1, 1]). */
export function sliderRest(range: [number, number] = [-1, 1]): number {
  return range[0] <= 0 && 0 <= range[1] ? 0 : range[0];
}

/** The named inputs (`"$lights"`) a layout uses in its widgets, `keys` and `gamepad` map. */
export function layoutNamedInputs(layout: PanelLayout): Set<NamedInput> {
  const set = new Set<NamedInput>();
  const add = (ref: InputRef) => {
    if (isNamedInput(ref)) set.add(ref);
  };
  for (const w of layout.widgets) widgetInputs(w).forEach(add);
  for (const b of Object.values(layout.keys ?? {})) add(typeof b === "string" ? b : b.input);
  Object.values(layout.gamepad ?? {}).forEach(add);
  return set;
}
