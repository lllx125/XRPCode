// Slider over a range (default [-1, 1]). Standard axes keep the screen convention of the joystick
// (vertical: top = -1); named inputs (issue #97) put `max` at the top and may have a custom range.
import { useRef, useState } from "react";
import { setTouch, type InputState } from "../input-state";
import { isNamedInput, type InputRef } from "../inputs";
import { sliderRest } from "../layout";

export function Slider({
  state, input, label, range, orientation, spring = false, aspect, disabled,
}: {
  state: InputState;
  input: InputRef;
  label?: string;
  /** Named inputs only; default [-1, 1]. */
  range?: [number, number];
  orientation?: "horizontal" | "vertical";
  spring?: boolean;
  /** w / h of the widget, to choose the default orientation. */
  aspect: number;
  disabled?: boolean;
}) {
  const vertical = (orientation ?? (aspect < 1 ? "vertical" : "horizontal")) === "vertical";
  const named = isNamedInput(input);
  const [min, max] = range ?? [-1, 1];
  const rest = sliderRest([min, max]);
  const el = useRef<HTMLDivElement>(null);
  const pointer = useRef<number | null>(null);
  const [value, setValue] = useState(rest); // the initial value is the rest value

  const publish = (v: number) => {
    setValue(v);
    setTouch(state, input, v);
  };
  const move = (e: React.PointerEvent) => {
    const r = el.current!.getBoundingClientRect();
    const frac = vertical ? (e.clientY - r.top) / (r.height || 1) : (e.clientX - r.left) / (r.width || 1);
    const f = Math.max(0, Math.min(1, frac)); // 0 = top / left edge, 1 = bottom / right edge
    // Named vertical: max at the top. Everything else: the value grows to the right / downwards.
    const along = vertical && named ? 1 - f : f;
    publish(min + along * (max - min));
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
    if (spring) publish(rest);
  };

  // Thumb position along the track, 0-100 % from the top / left edge.
  const along = (value - min) / (max - min);
  const pos = `${(vertical && named ? 1 - along : along) * 100}%`;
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
          "absolute rounded-full bg-surface-2 shadow-[inset_0_1px_3px_rgb(0_0_0/0.3)] " +
          (vertical ? "left-1/2 -translate-x-1/2 top-0 bottom-0 w-2" : "top-1/2 -translate-y-1/2 left-0 right-0 h-2")
        }
      />
      <div
        className="absolute h-8 w-8 rounded-full border-2 border-surface bg-gradient-to-br from-brand to-brand-2 shadow-[0_4px_10px_-2px_rgb(0_0_0/0.4)]"
        style={vertical ? { left: "50%", top: pos, transform: "translate(-50%, -50%)" } : { top: "50%", left: pos, transform: "translate(-50%, -50%)" }}
      />
      {label && <span className="absolute top-0 left-0 text-xs font-medium text-muted">{label}</span>}
      {/* Named inputs with a custom range show their current value. */}
      {named && range && (
        <span data-testid="slider-value" className="absolute bottom-0 right-0 text-xs tabular-nums text-muted">
          {Math.round(value * 100) / 100}
        </span>
      )}
    </div>
  );
}
