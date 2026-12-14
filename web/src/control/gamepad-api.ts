// Physical gamepad source (browser Gamepad API, "standard" mapping, as the official IDE).
import type { InputState } from "./input-state";
import { INPUT_COUNT, inputIndex, isNamedInput, namedVar, type InputName, type InputRef } from "./inputs";
import type { PanelLayout } from "./layout";

/** Axis magnitudes below this are 0. */
export const DEAD_ZONE = 0.08;

const AXIS_INPUTS: InputName[] = ["X1", "Y1", "X2", "Y2"];
/** `buttons[0..9]`. */
const BUTTON_INPUTS: InputName[] = [
  "BUTTON_A", "BUTTON_B", "BUTTON_X", "BUTTON_Y", "BUMPER_L", "BUMPER_R", "TRIGGER_L", "TRIGGER_R", "BACK", "START",
];
/** `buttons[12..15]`. */
const DPAD_INPUTS: InputName[] = ["DPAD_UP", "DPAD_DN", "DPAD_L", "DPAD_R"];

/** The per-panel `gamepad` map of a layout (`"buttons[4]"` / `"axes[2]"` -> input). */
export type GamepadMap = PanelLayout["gamepad"];

/** The standard mapping as `"buttons[n]"` / `"axes[n]"` -> standard input, for the controls that have one. */
function standardRouting(): Map<string, InputName> {
  const m = new Map<string, InputName>();
  AXIS_INPUTS.forEach((name, i) => m.set(`axes[${i}]`, name));
  BUTTON_INPUTS.forEach((name, i) => m.set(`buttons[${i}]`, name));
  DPAD_INPUTS.forEach((name, i) => m.set(`buttons[${12 + i}]`, name));
  return m;
}
const STANDARD = standardRouting();

/** Axis value with the dead zone applied. */
const deadZoned = (v: number) => (Math.abs(v) < DEAD_ZONE ? 0 : v);

/**
 * Copies one gamepad snapshot into the `gamepad` source. Controls listed in `map` go to their
 * target instead of the standard mapping (a remapped control no longer drives its standard input).
 */
function readPad(state: InputState, pad: Gamepad, map: NonNullable<GamepadMap>): void {
  // Standard inputs and named inputs collect the largest-magnitude value over all controls aimed
  // at them (a remap may point two controls at the same input).
  const std = new Array<number>(INPUT_COUNT).fill(0);
  const named = new Map<string, number>();
  const route = (target: InputRef, v: number) => {
    if (isNamedInput(target)) {
      const name = namedVar(target);
      if (Math.abs(v) > Math.abs(named.get(name) ?? 0)) named.set(name, v);
    } else {
      const i = inputIndex(target);
      if (Math.abs(v) > Math.abs(std[i])) std[i] = v;
    }
  };

  // Value of a physical control: axes get the dead zone; a button's analog `value` is kept for
  // remapped controls (so analog triggers stay analog), the D-pad buttons are on/off.
  const read = (key: string, remapped: boolean): number => {
    const [, kind, n] = /^(buttons|axes)\[(\d+)\]$/.exec(key)!;
    const i = Number(n);
    if (kind === "axes") return deadZoned(pad.axes[i] ?? 0);
    const b = pad.buttons[i];
    if (!remapped && i >= 12 && i <= 15) return b?.pressed ? 1 : 0;
    return b?.value ?? 0;
  };

  for (const [key, input] of STANDARD) if (!(key in map)) route(input, read(key, false));
  for (const [key, target] of Object.entries(map)) route(target, read(key, true));

  std.forEach((v, i) => state.set("gamepad", i, v));
  // Named targets: an idle control releases the input (falls back to its rest value) instead of
  // pulling it to 0.
  for (const target of Object.values(map)) {
    if (!isNamedInput(target)) continue;
    const name = namedVar(target);
    const v = named.get(name);
    if (v === undefined) state.clearNamed("gamepad", name);
    else state.setNamed("gamepad", name, v);
  }
}

/** What `attachGamepads` returns. */
export interface GamepadHandle {
  /** Stops polling and clears the `gamepad` source. */
  detach(): void;
  /** Installs the layout's `gamepad` map (undefined = standard mapping only); resets the source first. */
  setMap(map: GamepadMap): void;
}

/**
 * Polls `navigator.getGamepads()` with requestAnimationFrame while a gamepad is connected and
 * the page is visible. `onName` reports the connected gamepad's name (null when none).
 */
export function attachGamepads(state: InputState, onName?: (name: string | null) => void): GamepadHandle {
  let frame = 0;
  let name: string | null = null;
  let map: NonNullable<GamepadMap> = {};

  const firstPad = (): Gamepad | null => {
    const pads = navigator.getGamepads?.() ?? [];
    for (const p of pads) if (p && p.connected) return p;
    return null;
  };
  const report = (n: string | null) => {
    if (n !== name) {
      name = n;
      onName?.(n);
    }
  };

  const poll = () => {
    frame = 0;
    const pad = firstPad();
    if (!pad) {
      state.reset("gamepad");
      report(null);
      return;
    }
    report(pad.id);
    if (document.visibilityState !== "hidden") readPad(state, pad, map);
    frame = requestAnimationFrame(poll);
  };
  const start = () => {
    if (!frame) frame = requestAnimationFrame(poll);
  };
  const onVisibility = () => {
    if (document.visibilityState === "hidden") state.reset("gamepad");
  };

  window.addEventListener("gamepadconnected", start);
  window.addEventListener("gamepaddisconnected", start); // one more poll notices the disconnect
  document.addEventListener("visibilitychange", onVisibility);
  if (firstPad()) start(); // already connected before we attached
  return {
    detach: () => {
      window.removeEventListener("gamepadconnected", start);
      window.removeEventListener("gamepaddisconnected", start);
      document.removeEventListener("visibilitychange", onVisibility);
      if (frame) cancelAnimationFrame(frame);
      state.reset("gamepad");
    },
    setMap: (m) => {
      map = m ?? {};
      state.reset("gamepad"); // nothing stays driven by the previous routing
    },
  };
}
