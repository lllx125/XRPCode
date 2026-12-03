// Keeps a widget square inside a non-square grid area (specs/control-panel.md -> PanelCanvas).
import type { ReactNode } from "react";

/**
 * Centers its child in the largest square that fits the available area. The outer box is a
 * CSS size container, so the square's side is min(container width, container height).
 */
export function SquareBox({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full w-full items-center justify-center" style={{ containerType: "size" }}>
      <div style={{ width: "min(100cqw, 100cqh)", height: "min(100cqw, 100cqh)" }}>{children}</div>
    </div>
  );
}
