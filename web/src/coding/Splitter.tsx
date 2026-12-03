// Draggable splitter between two panes of the Coding Panel (specs/coding-panel.md -> Layout).
import { useCallback, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";

/** Pixels a focused splitter moves per arrow-key press. */
export const SPLITTER_KEY_STEP = 16;

/** Reads a stored size in px (null when missing, unreadable or storage is blocked). */
function readStored(key: string): number | null {
  try {
    const v = Number(localStorage.getItem(key));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

/**
 * A pane size in px, persisted in `localStorage[key]`. `initial` is used when nothing is
 * stored. The value is not clamped here: callers clamp at render time, because the limits
 * can depend on the current container size.
 */
export function useStoredSize(key: string, initial: () => number): [number, (px: number) => void] {
  const [size, setSize] = useState(() => readStored(key) ?? initial());
  const update = useCallback(
    (px: number) => {
      const rounded = Math.round(px);
      setSize(rounded);
      try {
        localStorage.setItem(key, String(rounded));
      } catch {
        /* storage blocked: the size just is not remembered */
      }
    },
    [key],
  );
  return [size, update];
}

/**
 * A 6 px drag handle.
 * - `orientation="vertical"`: a vertical bar between left and right panes (drag along x).
 * - `orientation="horizontal"`: a horizontal bar between top and bottom panes (drag along y).
 * `onDrag(delta)` receives the pointer movement in px since the drag started (positive =
 * right / down), so the caller computes `startSize ± delta` from the size it had at `onStart`.
 * Arrow keys report a single step of ±SPLITTER_KEY_STEP the same way (start + drag).
 */
export function Splitter({
  orientation,
  label,
  onStart,
  onDrag,
}: {
  orientation: "vertical" | "horizontal";
  label: string;
  onStart: () => void;
  onDrag: (delta: number) => void;
}) {
  const origin = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const vertical = orientation === "vertical";

  const down = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault(); // no text selection while dragging
    e.currentTarget.setPointerCapture?.(e.pointerId);
    origin.current = vertical ? e.clientX : e.clientY;
    setDragging(true);
    onStart();
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (origin.current === null) return;
    onDrag((vertical ? e.clientX : e.clientY) - origin.current);
  };
  const up = () => {
    origin.current = null;
    setDragging(false);
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const forward = vertical ? "ArrowRight" : "ArrowDown";
    const back = vertical ? "ArrowLeft" : "ArrowUp";
    if (e.key !== forward && e.key !== back) return;
    e.preventDefault();
    onStart();
    onDrag(e.key === forward ? SPLITTER_KEY_STEP : -SPLITTER_KEY_STEP);
  };

  return (
    <div
      role="separator"
      aria-orientation={orientation}
      aria-label={label}
      tabIndex={0}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onKeyDown={key}
      className={
        "shrink-0 touch-none bg-line transition-colors hover:bg-brand focus-visible:bg-brand focus-visible:outline-none " +
        (vertical ? "w-1.5 cursor-col-resize " : "h-1.5 cursor-row-resize ") +
        (dragging ? "bg-brand" : "")
      }
    />
  );
}
