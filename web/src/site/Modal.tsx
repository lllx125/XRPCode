import { X } from "lucide-react";
import { useRef, type ReactNode } from "react";

/** Minimal modal used by the Settings and Changelog dialogs (design system: `.dialog-backdrop` / `.dialog`). */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  // Whether the current press started on the backdrop itself. A drag that starts inside the
  // dialog (e.g. selecting text in an input) and ends on the backdrop fires `click` on the
  // backdrop too, and must not close the dialog (bug #91).
  const pressedOnBackdrop = useRef(false);
  return (
    <div
      className="dialog-backdrop"
      onPointerDown={(e) => {
        pressedOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        // Close only for a press that both started and ended on the dimmed backdrop.
        const fromBackdrop = pressedOnBackdrop.current;
        pressedOnBackdrop.current = false;
        if (fromBackdrop && e.target === e.currentTarget) onClose();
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
