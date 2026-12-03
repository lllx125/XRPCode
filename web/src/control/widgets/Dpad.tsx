// D-pad: four zones; a pointer in a diagonal corner presses the two adjacent directions.
import { useRef } from "react";
import type { InputState } from "../input-state";
import { inputIndex, type InputName } from "../inputs";

const DEFAULT_INPUTS: [InputName, InputName, InputName, InputName] = ["DPAD_UP", "DPAD_DN", "DPAD_L", "DPAD_R"];
const ARROWS = ["▲", "▼", "◀", "▶"];
const CELLS = [
  "col-start-2 row-start-1", // up
  "col-start-2 row-start-3", // down
  "col-start-1 row-start-2", // left
  "col-start-3 row-start-2", // right
];
/** A pointer farther than this fraction of the half-size from the center presses that direction. */
const THRESHOLD = 0.33;

export function Dpad({ state, inputs = DEFAULT_INPUTS, values, disabled }: { state: InputState; inputs?: [InputName, InputName, InputName, InputName]; values: number[]; disabled?: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  const pointer = useRef<number | null>(null);

  const publish = (pressed: [boolean, boolean, boolean, boolean]) =>
    inputs.forEach((name, i) => state.set("touch", inputIndex(name), pressed[i] ? 1 : 0));

  const move = (e: React.PointerEvent) => {
    const r = el.current!.getBoundingClientRect();
    const dx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2 || 1);
    const dy = (e.clientY - (r.top + r.height / 2)) / (r.height / 2 || 1);
    publish([dy < -THRESHOLD, dy > THRESHOLD, dx < -THRESHOLD, dx > THRESHOLD]);
  };
  const down = (e: React.PointerEvent) => {
    if (disabled || pointer.current !== null) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pointer.current = e.pointerId;
    move(e);
  };
  const up = (e: React.PointerEvent) => {
    if (pointer.current !== e.pointerId) return;
    pointer.current = null;
    publish([false, false, false, false]);
  };

  return (
    <div
      ref={el}
      data-testid="dpad"
      onPointerDown={down}
      onPointerMove={(e) => pointer.current === e.pointerId && move(e)}
      onPointerUp={up}
      onPointerCancel={up}
      className="w-full h-full grid grid-cols-3 grid-rows-3 select-none touch-none"
    >
      {inputs.map((name, i) => (
        <div
          key={name}
          className={
            "flex items-center justify-center rounded border text-xs " + CELLS[i] + " " +
            ((values[inputIndex(name)] ?? 0) > 0.5
              ? "bg-blue-600 text-white border-blue-700"
              : "bg-neutral-200 dark:bg-neutral-700 border-neutral-400 dark:border-neutral-500")
          }
        >
          {ARROWS[i]}
        </div>
      ))}
    </div>
  );
}
