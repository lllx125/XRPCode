// Virtual joystick: value = offset / radius per axis, clamped to the unit circle; release -> 0, 0.
import { useRef, useState } from "react";
import type { InputState } from "../input-state";
import { inputIndex, type InputName } from "../inputs";

export function Joystick({ state, axes, label, disabled }: { state: InputState; axes: [InputName, InputName]; label?: string; disabled?: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  const pointer = useRef<number | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 }); // unit circle coordinates

  /** Converts a pointer position to a clamped unit-circle offset and publishes it. */
  const move = (e: React.PointerEvent) => {
    const r = el.current!.getBoundingClientRect();
    const radius = Math.min(r.width, r.height) / 2 || 1;
    let x = (e.clientX - (r.left + r.width / 2)) / radius;
    let y = (e.clientY - (r.top + r.height / 2)) / radius;
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    setKnob({ x, y });
    state.set("touch", inputIndex(axes[0]), x);
    state.set("touch", inputIndex(axes[1]), y); // screen direction: down = +1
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
    setKnob({ x: 0, y: 0 });
    state.set("touch", inputIndex(axes[0]), 0);
    state.set("touch", inputIndex(axes[1]), 0);
  };

  return (
    <div
      ref={el}
      data-testid="joystick"
      onPointerDown={down}
      onPointerMove={(e) => pointer.current === e.pointerId && move(e)}
      onPointerUp={up}
      onPointerCancel={up}
      className="relative w-full h-full select-none touch-none flex items-center justify-center"
    >
      <div className="absolute rounded-full border-2 border-neutral-400 dark:border-neutral-500 bg-neutral-100 dark:bg-neutral-800 aspect-square h-full max-w-full" />
      <div
        className="absolute rounded-full bg-blue-600 aspect-square"
        style={{ width: "34%", left: `${50 + knob.x * 33}%`, top: `${50 + knob.y * 33}%`, transform: "translate(-50%, -50%)" }}
      />
      {label && <span className="absolute bottom-1 text-xs text-neutral-500">{label}</span>}
    </div>
  );
}
