// Merges the three input sources (touch, keyboard, physical gamepad) into one value array,
// plus one map of named-input values (issue #97).
import { INPUT_COUNT, inputIndex, isNamedInput, namedVar, type InputRef } from "./inputs";

export type InputSource = "touch" | "keys" | "gamepad";

/** Order used to break ties between sources of equal magnitude. */
const TIE_ORDER: InputSource[] = ["touch", "gamepad", "keys"];

export class InputState {
  private readonly sources: Record<InputSource, number[]> = {
    touch: new Array(INPUT_COUNT).fill(0),
    keys: new Array(INPUT_COUNT).fill(0),
    gamepad: new Array(INPUT_COUNT).fill(0),
  };
  /** Named-input values per source; keys are variable names without the `$`. */
  private readonly named: Record<InputSource, Map<string, number>> = {
    touch: new Map(),
    keys: new Map(),
    gamepad: new Map(),
  };
  /** Rest value of every named input the panel knows (default 0). */
  private readonly rests = new Map<string, number>();
  private readonly listeners = new Set<() => void>();

  /** Sets one input of one source. Toggle buttons simply keep their value here until tapped again. */
  set(source: InputSource, index: number, value: number): void {
    if (this.sources[source][index] === value) return;
    this.sources[source][index] = value;
    this.emit();
  }

  /** Sets one named input (`name` without the `$`) of one source. */
  setNamed(source: InputSource, name: string, value: number): void {
    const map = this.named[source];
    if (map.get(name) === value) return;
    map.set(name, value);
    this.emit();
  }

  /** Releases one source's hold on a named input (it falls back to its rest value). */
  clearNamed(source: InputSource, name: string): void {
    if (this.named[source].delete(name)) this.emit();
  }

  /**
   * Declares a named input and its rest value (a slider whose range excludes 0 rests at `min`).
   * Known names are always reported by `namedValues()`, so the sender can send them at rest.
   */
  defineNamed(name: string, rest = 0): void {
    if (this.rests.get(name) === rest) return;
    this.rests.set(name, rest);
    this.emit();
  }

  /** Clears one source only (standard and named values). */
  reset(source: InputSource): void {
    const arr = this.sources[source];
    const map = this.named[source];
    if (arr.every((v) => v === 0) && map.size === 0) return;
    arr.fill(0);
    map.clear();
    this.emit();
  }

  /** Clears every source: standard inputs go to 0, named inputs back to their rest values. */
  resetAll(): void {
    let changed = false;
    for (const arr of Object.values(this.sources)) {
      if (arr.some((v) => v !== 0)) changed = true;
      arr.fill(0);
    }
    for (const map of Object.values(this.named)) {
      if (map.size > 0) changed = true;
      map.clear();
    }
    if (changed) this.emit();
  }

  /**
   * Per index, the value with the largest magnitude among the sources
   * (ties: touch, then gamepad, then keys), so a phone and a keyboard never fight over neutral.
   */
  values(): number[] {
    const out = new Array<number>(INPUT_COUNT).fill(0);
    for (let i = 0; i < INPUT_COUNT; i++) {
      for (const s of TIE_ORDER) {
        const v = this.sources[s][i];
        if (Math.abs(v) > Math.abs(out[i])) out[i] = v;
      }
    }
    return out;
  }

  /**
   * Per known named input, the value furthest from its rest value among the sources
   * (ties: touch, then gamepad, then keys). A name no source has set is at its rest value.
   */
  namedValues(): Map<string, number> {
    const names = new Set<string>(this.rests.keys());
    for (const map of Object.values(this.named)) for (const n of map.keys()) names.add(n);
    const out = new Map<string, number>();
    for (const name of names) {
      const rest = this.rests.get(name) ?? 0;
      let best = rest;
      for (const s of TIE_ORDER) {
        const v = this.named[s].get(name);
        if (v !== undefined && Math.abs(v - rest) > Math.abs(best - rest)) best = v;
      }
      out.set(name, best);
    }
    return out;
  }

  /** Calls `cb` after every change; returns the unsubscribe function. */
  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(): void {
    for (const cb of [...this.listeners]) cb();
  }
}

/** Writes one value of the `touch` source to a standard or named input (used by the widgets). */
export function setTouch(state: InputState, ref: InputRef, value: number): void {
  if (isNamedInput(ref)) state.setNamed("touch", namedVar(ref), value);
  else state.set("touch", inputIndex(ref), value);
}

/**
 * The merged value of an input: standard inputs from `values` (the panel's mirror of
 * `state.values()`), named inputs from the state itself.
 */
export function inputValue(state: InputState, values: number[], ref: InputRef): number {
  if (isNamedInput(ref)) return state.namedValues().get(namedVar(ref)) ?? 0;
  return values[inputIndex(ref)] ?? 0;
}
