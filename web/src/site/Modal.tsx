import { X } from "lucide-react";
import type { ReactNode } from "react";

/** Minimal modal used by the Settings and Changelog dialogs (design system: `.dialog-backdrop` / `.dialog`). */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div
      className="dialog-backdrop"
      onClick={(e) => {
        // A click on the dimmed backdrop (not on the panel) closes the dialog.
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div role="dialog" aria-modal="true" aria-label={title} className="dialog">
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
          {/* Decorative close affordance; the backdrop and the dialog's own buttons also close it. */}
          <button type="button" className="icon-btn -mt-1 -mr-2 h-8 w-8" aria-hidden tabIndex={-1} onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
