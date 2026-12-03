// Four round buttons in a diamond: Y top, X left, B right, A bottom.
import type { InputState } from "../input-state";
import type { InputName } from "../inputs";
import { PressButton } from "./Button";
import { SquareBox } from "./SquareBox";

const POSITIONS: Array<{ input: InputName; label: string; left: string; top: string }> = [
  { input: "BUTTON_Y", label: "Y", left: "50%", top: "17%" },
  { input: "BUTTON_X", label: "X", left: "17%", top: "50%" },
  { input: "BUTTON_B", label: "B", left: "83%", top: "50%" },
  { input: "BUTTON_A", label: "A", left: "50%", top: "83%" },
];

export function Abxy({ state, values, disabled }: { state: InputState; values: number[]; disabled?: boolean }) {
  return (
    <SquareBox>
    <div className="relative w-full h-full">
      {POSITIONS.map((p) => (
        <PressButton
          key={p.input}
          state={state}
          values={values}
          input={p.input}
          label={p.label}
          round
          disabled={disabled}
          className="absolute -translate-x-1/2 -translate-y-1/2"
          style={{ left: p.left, top: p.top, width: "34%", height: "34%" }}
        />
      ))}
    </div>
    </SquareBox>
  );
}
