// Button widget and the shared press-button used by `abxy`.
import { useRef, useState, type CSSProperties } from "react";
import type { InputState } from "../input-state";
import { inputIndex, type InputName } from "../inputs";

export interface PressButtonProps {
  state: InputState;
  input: InputName;
  /** Merged input values (touch + keyboard + gamepad), used to show the pressed style. */
  values: number[];
  label?: string;
  mode?: "hold" | "toggle";
  color?: string;
  round?: boolean;
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
}

/** `hold`: pressed while a finger is down. `toggle`: flips on pointer down. */
export function PressButton({ state, input, values, label, mode = "hold", color, round, disabled, className, style }: PressButtonProps) {
  const index = inputIndex(input);
  const pointer = useRef<number | null>(null);
  const toggled = useRef(false);
  const [, force] = useState(0);
  const pressed = (values[index] ?? 0) > 0.5;

  const down = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (disabled || pointer.current !== null) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pointer.current = e.pointerId;
    if (mode === "toggle") {
      toggled.current = !toggled.current;
      state.set("touch", index, toggled.current ? 1 : 0);
      force((n) => n + 1);
    } else {
      state.set("touch", index, 1);
    }
  };
  const up = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (pointer.current !== e.pointerId) return;
    pointer.current = null;
    if (mode === "hold") state.set("touch", index, 0);
  };

  return (
    <button
      type="button"
      disabled={disabled}
      data-input={input}
      aria-pressed={pressed}
      onPointerDown={down}
      onPointerUp={up}
      onPointerCancel={up}
      onContextMenu={(e) => e.preventDefault()}
      className={
        "select-none touch-none border text-sm font-medium " +
        (round ? "rounded-full " : "rounded-lg ") +
        (pressed
          ? "bg-blue-600 text-white border-blue-700 "
          : "bg-neutral-200 dark:bg-neutral-700 border-neutral-400 dark:border-neutral-500 ") +
        (className ?? "")
      }
      style={{ ...(pressed || !color ? {} : { backgroundColor: color }), ...style }}
    >
      {label ?? input}
    </button>
  );
}

export function Button(props: { widget: { input: InputName; label?: string; mode?: "hold" | "toggle"; color?: string } } & Omit<PressButtonProps, "input" | "label" | "mode" | "color">) {
  const { widget, ...rest } = props;
  return <PressButton {...rest} {...widget} className="w-full h-full" />;
}
