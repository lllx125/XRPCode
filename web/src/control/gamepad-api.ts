// Physical gamepad source (browser Gamepad API, "standard" mapping, as the official IDE).
import type { InputState } from "./input-state";
import { inputIndex, type InputName } from "./inputs";

/** Axis magnitudes below this are 0. */
export const DEAD_ZONE = 0.08;

const AXIS_INPUTS: InputName[] = ["X1", "Y1", "X2", "Y2"];
/** `buttons[0..9]`. */
const BUTTON_INPUTS: InputName[] = [
  "BUTTON_A", "BUTTON_B", "BUTTON_X", "BUTTON_Y", "BUMPER_L", "BUMPER_R", "TRIGGER_L", "TRIGGER_R", "BACK", "START",
];
/** `buttons[12..15]`. */
const DPAD_INPUTS: InputName[] = ["DPAD_UP", "DPAD_DN", "DPAD_L", "DPAD_R"];

/** Copies one gamepad snapshot into the `gamepad` source. */
function readPad(state: InputState, pad: Gamepad): void {
  AXIS_INPUTS.forEach((name, i) => {
    const v = pad.axes[i] ?? 0;
    state.set("gamepad", inputIndex(name), Math.abs(v) < DEAD_ZONE ? 0 : v);
  });
  BUTTON_INPUTS.forEach((name, i) => state.set("gamepad", inputIndex(name), pad.buttons[i]?.value ?? 0));
  DPAD_INPUTS.forEach((name, i) => state.set("gamepad", inputIndex(name), pad.buttons[12 + i]?.pressed ? 1 : 0));
}

/**
 * Polls `navigator.getGamepads()` with requestAnimationFrame while a gamepad is connected and
 * the page is visible. `onName` reports the connected gamepad's name (null when none).
 */
export function attachGamepads(state: InputState, onName?: (name: string | null) => void): () => void {
  let frame = 0;
  let name: string | null = null;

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
    if (document.visibilityState !== "hidden") readPad(state, pad);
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
  return () => {
    window.removeEventListener("gamepadconnected", start);
    window.removeEventListener("gamepaddisconnected", start);
    document.removeEventListener("visibilitychange", onVisibility);
    if (frame) cancelAnimationFrame(frame);
    state.reset("gamepad");
  };
}
