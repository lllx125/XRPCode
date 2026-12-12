// Right-click menu of a motor: disconnect its wire or delete it.
// See specs/digital-twin.md -> MotorContextMenu.tsx.
import { useEffect, useRef } from "react";
import type { TwinMotor } from "./twin-file";

interface Props {
  motor: TwinMotor;
  /** Label of the port the motor is connected to, or null. */
  portLabel: string | null;
  /** Pointer position in pixels inside the page container. */
  at: { x: number; y: number };
  onDisconnect(): void;
  onDelete(): void;
  onClose(): void;
}

const MENU_WIDTH = 192; // w-48
const MENU_HEIGHT = 120; // generous; used only to keep the menu inside the page

export function MotorContextMenu({ motor, portLabel, at, onDisconnect, onDelete, onClose }: Props) {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [onClose]);

  // Clamp so the menu stays inside the container (its parent is the positioned page root).
  const parent = root.current?.parentElement;
  const maxX = (parent?.clientWidth ?? Infinity) - MENU_WIDTH - 8;
  const maxY = (parent?.clientHeight ?? Infinity) - MENU_HEIGHT - 8;
  const left = Math.max(8, Math.min(at.x, maxX));
  const top = Math.max(8, Math.min(at.y, maxY));

  return (
    <div ref={root} role="menu" aria-label={`${motor.label} menu`} style={{ left, top }} className="card absolute z-30 w-48 bg-surface/95 p-1 text-sm shadow-pop backdrop-blur-md animate-pop-in">
      <div className="px-2 py-1">
        <div className="font-semibold">{motor.label}</div>
        <div className="text-xs text-muted">
          {motor.type === "n20" ? "N20 motor" : "XRP motor"} · {portLabel ?? "not connected"}
        </div>
      </div>
      {motor.port && (
        <button type="button" role="menuitem" className="w-full rounded-md px-2 py-1.5 text-left hover:bg-surface-2" onClick={() => { onDisconnect(); onClose(); }}>
          Disconnect
        </button>
      )}
      <button type="button" role="menuitem" className="w-full rounded-md px-2 py-1.5 text-left text-danger hover:bg-surface-2" onClick={() => { onDelete(); onClose(); }}>
        Delete motor
      </button>
    </div>
  );
}
