// The layout dropdown of the Control Panel header (issue #97): None, Default gamepad, the robot's
// panels, and the editing actions. Replaces the old ⋮ menu. See specs/control-panel.md.
import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, TriangleAlert } from "lucide-react";
import { useTranslation } from "@/site/i18n";
import type { PanelEntry, Selection } from "./registry";

export interface LayoutPickerProps {
  entries: PanelEntry[];
  selection: Selection;
  onSelect(sel: Selection): void;
  onReload(): void;
  onEdit(): void;
  onNewFromDefault(): void;
  /** False without a session, while a program runs, or where files cannot be edited (phones). */
  canEdit: boolean;
  /** A program is running: robot commands (Reload, writing files) are refused. */
  busy?: boolean;
  /** Hides Edit layout and New panel from default (robot page without a Code tab). */
  hideEdit?: boolean;
}

export function LayoutPicker({ entries, selection, onSelect, onReload, onEdit, onNewFromDefault, canEdit, busy, hideEdit }: LayoutPickerProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  const selectedEntry = entries.find((e) => e.path === selection);
  const label =
    selection === "none" ? t("xrpcode.control.layoutNone", "None")
    : selection === "default" ? t("xrpcode.control.layoutDefault", "Default gamepad")
    : selectedEntry?.title ?? selection;

  // Close on a click outside the dropdown.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  // Focus the first item when the menu opens (keyboard users land inside it).
  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>('[role^="menuitem"]:not([disabled])')?.focus();
  }, [open]);

  /** Arrow keys move between enabled items, Escape closes and returns focus to the button. */
  const onMenuKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      setOpen(false);
      root.current?.querySelector<HTMLElement>("button")?.focus();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])') ?? [])];
    if (!items.length) return;
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "ArrowDown" ? (at + 1) % items.length : (at - 1 + items.length) % items.length;
    items[next].focus();
  };

  const pick = (sel: Selection) => {
    setOpen(false);
    onSelect(sel);
  };
  const act = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  const robotPanelSelected = !!selectedEntry;
  // Disabled items say why in their tooltip.
  const whyNoEdit = busy
    ? t("xrpcode.control.whyBusy", "Stop the running program first")
    : t("xrpcode.control.whyNoSession", "Connect to a robot first");
  const editTitle = !robotPanelSelected ? t("xrpcode.control.whyNoPanel", "Pick a panel from the robot first") : !canEdit ? whyNoEdit : undefined;

  return (
    <div ref={root} className="relative min-w-0" onKeyDown={open ? onMenuKey : undefined}>
      <button
        type="button"
        aria-label={t("xrpcode.control.layout", "Layout")}
        aria-haspopup="menu"
        aria-expanded={open}
        className="btn btn-secondary btn-sm max-w-[16rem]"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="truncate font-semibold">{label}</span>
        <ChevronDown size={14} aria-hidden />
      </button>
      {open && (
        <div ref={menu} role="menu" className="card absolute left-0 top-full mt-1 z-20 w-64 max-h-80 overflow-auto p-1 shadow-pop text-left">
          <Item checked={selection === "none"} onClick={() => pick("none")}>{t("xrpcode.control.layoutNone", "None")}</Item>
          <Item checked={selection === "default"} onClick={() => pick("default")}>{t("xrpcode.control.layoutDefault", "Default gamepad")}</Item>
          {entries.length > 0 && <div role="separator" className="my-1 border-t border-line" />}
          {entries.map((e) => (
            <Item key={e.path} checked={selection === e.path} title={e.error ?? e.path} onClick={() => pick(e.path)}>
              <span className="truncate">{e.title}</span>
              {e.error && <TriangleAlert size={14} className="text-danger shrink-0" aria-label={t("xrpcode.control.hasError", "has an error")} />}
            </Item>
          ))}
          <div role="separator" className="my-1 border-t border-line" />
          {!hideEdit && (
            <Item action disabled={!robotPanelSelected || !canEdit} title={editTitle} onClick={act(onEdit)}>{t("xrpcode.control.editLayout", "Edit layout")}</Item>
          )}
          {!hideEdit && (
            <Item action disabled={!canEdit} title={canEdit ? undefined : whyNoEdit} onClick={act(onNewFromDefault)}>{t("xrpcode.control.newFromDefault", "New panel from default")}</Item>
          )}
          <Item action disabled={!!busy} title={busy ? whyNoEdit : undefined} onClick={act(onReload)}>{t("xrpcode.control.reloadPanels", "Reload panels")}</Item>
        </div>
      )}
    </div>
  );
}

/** One menu row: a radio-like item (`checked`) or an action. */
function Item({
  children, onClick, disabled, checked, action, title,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  checked?: boolean;
  action?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      role={action ? "menuitem" : "menuitemradio"}
      aria-checked={action ? undefined : !!checked}
      disabled={disabled}
      title={title}
      onClick={onClick}
      className="flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-left text-sm hover:bg-surface-2 focus:bg-surface-2 focus:outline-none disabled:opacity-40"
    >
      {!action && <Check size={14} className={checked ? "shrink-0" : "shrink-0 invisible"} aria-hidden />}
      {children}
    </button>
  );
}
