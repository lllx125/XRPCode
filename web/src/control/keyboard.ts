// Keyboard source: maps `KeyboardEvent.code` to inputs (the official IDE mapping plus layout overrides).
import type { InputState } from "./input-state";
import { inputIndex, isNamedInput, namedVar, type InputName, type InputRef } from "./inputs";
import type { KeyBinding } from "./layout";

export interface KeyBind {
  /** A standard input or a `$named` input (issue #97). */
  input: InputRef;
  value: number;
}
export type KeyMap = Record<string, KeyBind>;

/** Official IDE mapping (XRPWeb `joystickmgr.ts`). */
export const DEFAULT_KEYS: KeyMap = (() => {
  const m: KeyMap = {
    KeyA: { input: "X1", value: -1 }, KeyD: { input: "X1", value: 1 },
    KeyW: { input: "Y1", value: -1 }, KeyS: { input: "Y1", value: 1 },
    KeyJ: { input: "X2", value: -1 }, KeyL: { input: "X2", value: 1 },
    KeyI: { input: "Y2", value: -1 }, KeyK: { input: "Y2", value: 1 },
    ArrowUp: { input: "DPAD_UP", value: 1 }, ArrowDown: { input: "DPAD_DN", value: 1 },
    ArrowLeft: { input: "DPAD_L", value: 1 }, ArrowRight: { input: "DPAD_R", value: 1 },
    Digit9: { input: "BACK", value: 1 }, Digit0: { input: "START", value: 1 },
  };
  const digits: InputName[] = ["BUTTON_A", "BUTTON_B", "BUTTON_X", "BUTTON_Y", "BUMPER_L", "BUMPER_R", "TRIGGER_L", "TRIGGER_R"];
  digits.forEach((input, i) => (m["Digit" + (i + 1)] = { input, value: 1 }));
  return m;
})();

/** Defaults plus the layout's `keys` (which override the defaults for those keys). */
export function buildKeyMap(layoutKeys?: Record<string, KeyBinding>): KeyMap {
  const map: KeyMap = { ...DEFAULT_KEYS };
  for (const [code, b] of Object.entries(layoutKeys ?? {})) {
    map[code] = typeof b === "string" ? { input: b, value: 1 } : { input: b.input, value: b.value };
  }
  return map;
}

/** Keys typed into editors and form fields never drive the robot. */
function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable;
}

/**
 * Listens on `window`. For each input the most recently pressed of its held keys wins, so
 * releasing one of two opposite keys while the other is held restores the held one's value.
 */
export function attachKeyboard(state: InputState, keys: KeyMap): () => void {
  const held: string[] = []; // pressed codes, oldest first

  /**
   * Recomputes the `keys` source for one input from the held keys. A named input with no key
   * held is released, so it falls back to its rest value.
   */
  const apply = (input: InputRef) => {
    let value = 0;
    let anyHeld = false;
    for (const code of held) {
      if (keys[code]?.input === input) {
        value = keys[code].value;
        anyHeld = true;
      }
    }
    if (isNamedInput(input)) {
      if (anyHeld) state.setNamed("keys", namedVar(input), value);
      else state.clearNamed("keys", namedVar(input));
    } else {
      state.set("keys", inputIndex(input), value);
    }
  };

  const onDown = (e: KeyboardEvent) => {
    const bind = keys[e.code];
    if (!bind || e.repeat || e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return;
    e.preventDefault(); // no page scroll
    if (!held.includes(e.code)) held.push(e.code);
    apply(bind.input);
  };
  const onUp = (e: KeyboardEvent) => {
    const bind = keys[e.code];
    const at = held.indexOf(e.code);
    if (!bind || at < 0) return;
    held.splice(at, 1);
    apply(bind.input);
  };
  // Losing focus means we never see the key-up events.
  const onBlur = () => {
    held.length = 0;
    state.reset("keys");
  };

  window.addEventListener("keydown", onDown);
  window.addEventListener("keyup", onUp);
  window.addEventListener("blur", onBlur);
  return () => {
    window.removeEventListener("keydown", onDown);
    window.removeEventListener("keyup", onUp);
    window.removeEventListener("blur", onBlur);
    onBlur();
  };
}

/** Human-readable list of the bindings, for the legend (e.g. `W: Y1 -1`). */
export function describeKeys(keys: KeyMap): string[] {
  const label = (code: string) => code.replace(/^Key|^Digit/, "");
  return Object.entries(keys).map(([code, b]) => `${label(code)}: ${b.input}${b.value !== 1 ? " " + b.value : ""}`);
}
