// Virtual joystick: value = offset / radius per axis, clamped to the unit circle; release -> 0, 0.
import { useRef, useState } from "react";
import type { InputState } from "../input-state";
import { inputIndex, type InputName } from "../inputs";
import { SquareBox } from "./SquareBox";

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
    <SquareBox>
    <div
      ref={el}
      data-testid="joystick"
      onPointerDown={down}
      onPointerMove={(e) => pointer.current === e.pointerId && move(e)}
      onPointerUp={up}
      onPointerCancel={up}
      className="relative w-full h-full select-none touch-none flex items-center justify-center"
    >
      {/* Base: recessed disc with a ring and an inner guide ring. */}
      <div className="absolute rounded-full border-2 border-line bg-surface-2 shadow-[inset_0_4px_12px_rgb(0_0_0/0.22),0_0_0_4px_var(--xc-surface)] inset-0" />
      <div aria-hidden className="absolute rounded-full border border-dashed border-muted/40 aspect-square h-[68%]" />
      {/* Knob: gradient dome with a soft drop shadow. */}
      <div
        className="absolute rounded-full bg-gradient-to-br from-brand to-brand-2 shadow-[0_6px_14px_-2px_rgb(0_0_0/0.4),inset_0_2px_3px_rgb(255_255_255/0.35)] aspect-square"
        style={{ width: "34%", left: `${50 + knob.x * 33}%`, top: `${50 + knob.y * 33}%`, transform: "translate(-50%, -50%)" }}
      />
      {label && <span className="absolute bottom-1 text-xs font-medium text-muted">{label}</span>}
    </div>
    </SquareBox>
  );
}
