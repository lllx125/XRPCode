// The file tree's right-click menu (specs/coding-panel.md -> "FileMenu.tsx", issue #159).
// A small fixed-position `role="menu"` rendered in a portal, with keyboard navigation.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type MenuItem =
  | { label: string; shortcut?: string; disabled?: boolean; title?: string; onSelect: () => void }
  | "separator";

export interface FileMenuProps {
  /** Pointer position (viewport px); the panel is clamped to stay inside the window. */
  x: number;
  y: number;
  items: MenuItem[];
  onClose: () => void;
}

export function FileMenu({ x, y, items, onClose }: FileMenuProps) {
  const ref = useRef<HTMLUListElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  // Clamp into the viewport once the real size is known.
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    setPos({
      left: Math.max(0, Math.min(x, window.innerWidth - box.width)),
      top: Math.max(0, Math.min(y, window.innerHeight - box.height)),
    });
  }, [x, y, items]);

  // Focus the first enabled item.
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, []);

  // Close on outside pointer, scroll or window blur.
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("scroll", onClose, true);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("scroll", onClose, true);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      return onClose();
    }
    const buttons = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
    if (buttons.length === 0) return;
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    let next: number | null = null;
    if (e.key === "ArrowDown") next = (at + 1) % buttons.length;
    else if (e.key === "ArrowUp") next = (at - 1 + buttons.length) % buttons.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = buttons.length - 1;
    if (next === null) return; // Enter / Space activate the focused button natively
    e.preventDefault();
    buttons[next].focus();
  };

  return createPortal(
    <ul
      ref={ref}
      role="menu"
      className="card fixed z-50 min-w-48 py-1 text-sm shadow-lg"
      style={{ left: pos.left, top: pos.top }}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((item, i) =>
        item === "separator" ? (
          <li key={`sep${i}`} role="separator" className="my-1 border-t border-line" />
        ) : (
          <li key={item.label} role="none">
            <button
              role="menuitem"
              disabled={item.disabled}
              title={item.title}
              className="flex w-full items-center justify-between gap-6 whitespace-nowrap px-3 py-1 text-left hover:bg-brand-soft hover:text-brand focus:bg-brand-soft focus:text-brand focus:outline-none disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-inherit"
              onClick={() => {
                onClose();
                item.onSelect();
              }}
            >
              <span>{item.label}</span>
              {item.shortcut && <span className="text-xs text-muted">{item.shortcut}</span>}
            </button>
          </li>
        ),
      )}
    </ul>,
    document.body,
  );
}
