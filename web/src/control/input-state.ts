// Merges the three input sources (touch, keyboard, physical gamepad) into one value array.
import { INPUT_COUNT } from "./inputs";

export type InputSource = "touch" | "keys" | "gamepad";

/** Order used to break ties between sources of equal magnitude. */
const TIE_ORDER: InputSource[] = ["touch", "gamepad", "keys"];

export class InputState {
  private readonly sources: Record<InputSource, number[]> = {
    touch: new Array(INPUT_COUNT).fill(0),
    keys: new Array(INPUT_COUNT).fill(0),
    gamepad: new Array(INPUT_COUNT).fill(0),
  };
  private readonly listeners = new Set<() => void>();

  /** Sets one input of one source. Toggle buttons simply keep their value here until tapped again. */
  set(source: InputSource, index: number, value: number): void {
    if (this.sources[source][index] === value) return;
    this.sources[source][index] = value;
    this.emit();
  }

  /** Clears one source only. */
  reset(source: InputSource): void {
    const arr = this.sources[source];
    if (arr.every((v) => v === 0)) return;
    arr.fill(0);
    this.emit();
  }

  resetAll(): void {
    let changed = false;
    for (const arr of Object.values(this.sources)) {
      if (arr.some((v) => v !== 0)) changed = true;
      arr.fill(0);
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

  /** Calls `cb` after every change; returns the unsubscribe function. */
  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(): void {
    for (const cb of [...this.listeners]) cb();
  }
}
