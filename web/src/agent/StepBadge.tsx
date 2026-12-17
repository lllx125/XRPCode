// Numbered circle of the setup stepper: a check when done, highlighted when current, dim when later.
import { Check } from "lucide-react";

export function StepBadge({ n, done = false, dim = false }: { n: number; done?: boolean; dim?: boolean }) {
  const tone = done ? "bg-success text-white" : dim ? "bg-surface-2 text-muted" : "bg-gradient-to-br from-brand to-brand-2 text-brand-fg";
  return (
    <span aria-hidden="true" className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${tone}`}>
      {done ? <Check size={15} strokeWidth={3} /> : n}
    </span>
  );
}
