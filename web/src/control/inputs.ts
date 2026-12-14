// The 18 inputs of the official `XRPLib.gamepad.Gamepad` and how they travel over XPP.
// Mirrors XRPLib/gamepad.py and XRPWeb `joystickmgr.ts` exactly (see specs/control-panel.md).
import { XPP_VAR, type XppMessage, type XppValue, type XppVarType } from "@xrpcode/core";

/**
 * The official inputs; the array index is the input index.
 * Value convention (the official browser's): axes in [-1, 1] with screen directions
 * (up = -1, right = +1; the robot's `get_value` negates them, so programs see up = +1).
 * Buttons and triggers are in [0, 1].
 */
export const INPUTS = [
  "X1", "Y1", "X2", "Y2",
  "BUTTON_A", "BUTTON_B", "BUTTON_X", "BUTTON_Y",
  "BUMPER_L", "BUMPER_R", "TRIGGER_L", "TRIGGER_R",
  "BACK", "START",
  "DPAD_UP", "DPAD_DN", "DPAD_L", "DPAD_R",
] as const;

export type InputName = (typeof INPUTS)[number];

/** Number of inputs (the official Gamepad stores exactly 18 values). */
export const INPUT_COUNT = INPUTS.length;

/** The four analog axes (the first four inputs). */
export const AXES = ["X1", "Y1", "X2", "Y2"] as const;

/** Index of an input by name. */
export function inputIndex(name: InputName): number {
  return INPUTS.indexOf(name);
}

/** True when `name` is a valid input name. */
export function isInputName(name: unknown): name is InputName {
  return typeof name === "string" && (INPUTS as readonly string[]).includes(name);
}

/** True for the four analog axes. */
export function isAxis(name: InputName): boolean {
  return (AXES as readonly string[]).includes(name);
}

/** XPP variable id of an input: `$gamepad.x1` = 1 … `$gamepad.dpad_r` = 18. */
export function xppId(index: number): number {
  return index + 1;
}

/** XPP id of `$gamepad.enabled`, reported by the robot while a program reads the gamepad. */
export const GAMEPAD_ENABLED_ID = 19;

/** Axes are floats; buttons, bumpers, triggers and the D-pad are ints 0/1 on the robot. */
export function xppType(index: number): typeof XPP_VAR.FLOAT | typeof XPP_VAR.INT {
  return index < AXES.length ? XPP_VAR.FLOAT : XPP_VAR.INT;
}

/** All-zero values: the neutral gamepad. */
export const NEUTRAL: number[] = new Array(INPUT_COUNT).fill(0);

/** A `last` array that makes every index count as changed (forces a full update). */
export const FORCE_FULL_UPDATE: number[] = new Array(INPUT_COUNT).fill(NaN);

/** The value as it is sent: int inputs are rounded. */
function sentValue(index: number, v: number): number {
  return xppType(index) === XPP_VAR.INT ? Math.round(v) : v;
}

/**
 * A `var_update` with every input that changed by more than `tolerance` since `last`,
 * or `null` if nothing changed (XRPWeb `getChangedBytes`). NaN in `last` always counts as changed.
 */
export function buildUpdate(current: number[], last: number[], tolerance = 0.001): XppMessage | null {
  const values: XppValue[] = [];
  for (let i = 0; i < INPUT_COUNT; i++) {
    const now = sentValue(i, current[i] ?? 0);
    const before = last[i];
    // `!(diff <= tol)` also treats NaN (never sent) as changed.
    if (!(Math.abs(now - sentValue(i, before ?? NaN)) <= tolerance)) {
      values.push({ id: xppId(i), type: xppType(i), value: now });
    }
  }
  return values.length ? { type: "var_update", values } : null;
}

// ---------------------------------------------------------------------------------------------
// Named inputs (issue #97): custom XPP variables (ids >= 38) a robot program declares with the
// official `XRPLib.puppet` API. In layouts they are written `"$name"`.
// ---------------------------------------------------------------------------------------------

/** A named input as written in a layout: `$` followed by the XPP variable name. */
export type NamedInput = `$${string}`;
/** Anything a widget, key or physical control can drive. */
export type InputRef = InputName | NamedInput;

/** True when `ref` is written as a named input (starts with `$`; validity is `isValidNamedInput`). */
export function isNamedInput(ref: unknown): ref is NamedInput {
  return typeof ref === "string" && ref.startsWith("$");
}

/** Valid names: `$` + a letter or `_`, then up to 30 letters, digits or `_`. */
const NAMED_INPUT_RE = /^\$[A-Za-z_][A-Za-z0-9_]{0,30}$/;

export function isValidNamedInput(ref: unknown): ref is NamedInput {
  return typeof ref === "string" && NAMED_INPUT_RE.test(ref);
}

/** The XPP variable name of a named input: `"$lights"` -> `"lights"`. */
export function namedVar(ref: NamedInput): string {
  return ref.slice(1);
}

/** A custom variable the robot declared (from its VAR_DEF). */
export interface NamedDef {
  id: number;
  varType: XppVarType;
}

/** The value as the robot's variable type wants it: bool on/off, int rounded, float as is. */
export function toXppValue(varType: XppVarType, value: number): number | boolean {
  if (varType === XPP_VAR.BOOL) return Math.abs(value) >= 0.5;
  if (varType === XPP_VAR.INT) return Math.round(value);
  return value;
}

/**
 * The `var_update` entries for named inputs whose value changed by more than `tolerance` since
 * `last` (a name missing in `last` counts as changed). Names without a def are skipped.
 */
export function buildNamedUpdate(
  current: Map<string, number>,
  last: Map<string, number>,
  defs: Map<string, NamedDef>,
  tolerance = 0.001,
): XppValue[] {
  const out: XppValue[] = [];
  for (const [name, v] of current) {
    const def = defs.get(name);
    if (!def) continue;
    const before = last.get(name);
    if (before !== undefined && Math.abs(v - before) <= tolerance) continue;
    out.push({ id: def.id, type: def.varType, value: toXppValue(def.varType, v) });
  }
  return out;
}
