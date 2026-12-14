// D-pad: four zones; a pointer in a diagonal corner presses the two adjacent directions.
import { useRef } from "react";
import { inputValue, setTouch, type InputState } from "../input-state";
import type { InputRef } from "../inputs";
import { SquareBox } from "./SquareBox";

const DEFAULT_INPUTS: [InputRef, InputRef, InputRef, InputRef] = ["DPAD_UP", "DPAD_DN", "DPAD_L", "DPAD_R"];
const ARROWS = ["▲", "▼", "◀", "▶"];
const CELLS = [
  "col-start-2 row-start-1", // up
  "col-start-2 row-start-3", // down
  "col-start-1 row-start-2", // left
  "col-start-3 row-start-2", // right
];
/** A pointer farther than this fraction of the half-size from the center presses that direction. */
const THRESHOLD = 0.33;

export function Dpad({ state, inputs = DEFAULT_INPUTS, values, disabled }: { state: InputState; inputs?: [InputRef, InputRef, InputRef, InputRef]; values: number[]; disabled?: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  const pointer = useRef<number | null>(null);

  const publish = (pressed: [boolean, boolean, boolean, boolean]) =>
    inputs.forEach((ref, i) => setTouch(state, ref, pressed[i] ? 1 : 0));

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
    <SquareBox>
    <div
      ref={el}
      data-testid="dpad"
      onPointerDown={down}
      onPointerMove={(e) => pointer.current === e.pointerId && move(e)}
      onPointerUp={up}
      onPointerCancel={up}
      className="w-full h-full grid grid-cols-3 grid-rows-3 select-none touch-none gap-0.5"
    >
      {/* Center hub of the cross (decorative). */}
      <div aria-hidden className="col-start-2 row-start-2 m-0.5 rounded-full bg-surface-2 shadow-[inset_0_1px_3px_rgb(0_0_0/0.25)]" />
      {inputs.map((ref, i) => (
        <div
          key={i}
          className={
            "flex items-center justify-center rounded-lg border text-xs transition-all duration-100 " + CELLS[i] + " " +
            (inputValue(state, values, ref) > 0.5
              ? "border-transparent bg-gradient-to-br from-brand to-brand-2 text-brand-fg shadow-[inset_0_2px_5px_rgb(0_0_0/0.25),0_0_14px_-2px_var(--xc-brand)]"
              : "border-line bg-surface text-fg shadow-[0_3px_0_var(--xc-line),0_5px_10px_-6px_rgb(0_0_0/0.3)]")
          }
        >
          {ARROWS[i]}
        </div>
      ))}
    </div>
    </SquareBox>
  );
}
