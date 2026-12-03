// Slider over [-1, 1] (axis inputs). Vertical: top = -1 (screen direction, like the joystick).
import { useRef, useState } from "react";
import type { InputState } from "../input-state";
import { inputIndex, type InputName } from "../inputs";

export function Slider({
  state, input, label, orientation, spring = false, aspect, disabled,
}: {
  state: InputState;
  input: InputName;
  label?: string;
  orientation?: "horizontal" | "vertical";
  spring?: boolean;
  /** w / h of the widget, to choose the default orientation. */
  aspect: number;
  disabled?: boolean;
}) {
  const vertical = (orientation ?? (aspect < 1 ? "vertical" : "horizontal")) === "vertical";
  const el = useRef<HTMLDivElement>(null);
  const pointer = useRef<number | null>(null);
  const [value, setValue] = useState(0);
  const index = inputIndex(input);

  const publish = (v: number) => {
    setValue(v);
    state.set("touch", index, v);
  };
  const move = (e: React.PointerEvent) => {
    const r = el.current!.getBoundingClientRect();
    const frac = vertical ? (e.clientY - r.top) / (r.height || 1) : (e.clientX - r.left) / (r.width || 1);
    publish(Math.max(-1, Math.min(1, frac * 2 - 1)));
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
    if (spring) publish(0);
  };

  const pos = `${(value + 1) * 50}%`;
  return (
    <div
      ref={el}
      data-testid="slider"
      onPointerDown={down}
      onPointerMove={(e) => pointer.current === e.pointerId && move(e)}
      onPointerUp={up}
      onPointerCancel={up}
      className="relative w-full h-full select-none touch-none"
    >
      <div
        className={
          "absolute rounded-full bg-neutral-300 dark:bg-neutral-600 " +
          (vertical ? "left-1/2 -translate-x-1/2 top-0 bottom-0 w-2" : "top-1/2 -translate-y-1/2 left-0 right-0 h-2")
        }
      />
      <div
        className="absolute rounded-full bg-blue-600 w-8 h-8"
        style={vertical ? { left: "50%", top: pos, transform: "translate(-50%, -50%)" } : { top: "50%", left: pos, transform: "translate(-50%, -50%)" }}
      />
      {label && <span className="absolute top-0 left-0 text-xs text-neutral-500">{label}</span>}
    </div>
  );
}
