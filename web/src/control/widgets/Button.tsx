// Button widget and the shared press-button used by `abxy`.
import { useRef, useState, type CSSProperties } from "react";
import {
  Circle, Hand, Lightbulb, Power, Play, RotateCcw, RotateCw, Square, Star, Volume2, Zap,
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, type LucideIcon,
} from "lucide-react";
import { inputValue, setTouch, type InputState } from "../input-state";
import type { InputRef } from "../inputs";
import type { ButtonIcon } from "../layout";

/** `BUTTON_ICONS` name -> lucide icon (issue #97). */
export const ICON_COMPONENTS: Record<ButtonIcon, LucideIcon> = {
  lightbulb: Lightbulb, zap: Zap, power: Power, play: Play, square: Square, circle: Circle,
  "arrow-up": ArrowUp, "arrow-down": ArrowDown, "arrow-left": ArrowLeft, "arrow-right": ArrowRight,
  "rotate-cw": RotateCw, "rotate-ccw": RotateCcw, hand: Hand, "volume-2": Volume2, star: Star,
};

export interface PressButtonProps {
  state: InputState;
  /** A standard input or a `$named` input. */
  input: InputRef;
  /** Merged input values (touch + keyboard + gamepad), used to show the pressed style. */
  values: number[];
  label?: string;
  mode?: "hold" | "toggle";
  color?: string;
  /** Drawn above the label (alone when there is no label). */
  icon?: ButtonIcon;
  round?: boolean;
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
}

/** `hold`: pressed while a finger is down. `toggle`: flips on pointer down. */
export function PressButton({ state, input, values, label, mode = "hold", color, icon, round, disabled, className, style }: PressButtonProps) {
  const pointer = useRef<number | null>(null);
  const toggled = useRef(false);
  const [, force] = useState(0);
  const Icon = icon ? ICON_COMPONENTS[icon] : undefined;
  const pressed = inputValue(state, values, input) > 0.5;

  const down = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (disabled || pointer.current !== null) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pointer.current = e.pointerId;
    if (mode === "toggle") {
      toggled.current = !toggled.current;
      setTouch(state, input, toggled.current ? 1 : 0);
      force((n) => n + 1);
    } else {
      setTouch(state, input, 1);
    }
  };
  const up = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (pointer.current !== e.pointerId) return;
    pointer.current = null;
    if (mode === "hold") setTouch(state, input, 0);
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
        // Tactile key: raised and softly shadowed at rest, brand gradient and sunken while pressed.
        "select-none touch-none border text-sm flex flex-col items-center justify-center gap-0.5 font-semibold transition-all duration-100 disabled:cursor-not-allowed " +
        (round ? "rounded-full " : "rounded-xl ") +
        (pressed
          ? "scale-[0.96] border-transparent bg-gradient-to-br from-brand to-brand-2 text-brand-fg shadow-[inset_0_2px_6px_rgb(0_0_0/0.25),0_0_18px_-2px_var(--xc-brand)] "
          : "border-line bg-surface text-fg shadow-[0_3px_0_var(--xc-line),0_6px_14px_-6px_rgb(0_0_0/0.3)] hover:border-brand/50 ") +
        (className ?? "")
      }
      style={{ ...(pressed || !color ? {} : { backgroundColor: color }), ...style }}
    >
      {Icon && <Icon size={20} aria-hidden className="mx-auto" />}
      {/* With an icon the label is optional; without one the input name is the fallback label. */}
      {(label ?? (Icon ? undefined : input))}
    </button>
  );
}

export function Button(props: { widget: { input: InputRef; label?: string; mode?: "hold" | "toggle"; color?: string; icon?: ButtonIcon } } & Omit<PressButtonProps, "input" | "label" | "mode" | "color">) {
  const { widget, ...rest } = props;
  return <PressButton {...rest} {...widget} className="w-full h-full" />;
}
