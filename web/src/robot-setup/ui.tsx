// Small shared UI bits of the Robot setup dialogs (shared design-system classes from app.css).
import { AlertCircle } from "lucide-react";
import type { ButtonHTMLAttributes } from "react";

/** A normal (secondary) or primary button. */
export function Btn({ primary, className = "", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return <button type="button" className={`btn ${primary ? "btn-primary" : "btn-secondary"} ${className}`} {...rest} />;
}

/** A red error banner. */
export function ErrorBanner({ children }: { children: React.ReactNode }) {
  return (
    <div role="alert" className="banner banner-danger">
      <AlertCircle aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** A simple progress bar (0..100). */
export function Progress({ percent }: { percent: number }) {
  return (
    <div role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="h-2 w-full overflow-hidden rounded-full bg-surface-2">
      <div className="h-full rounded-full bg-gradient-to-r from-brand to-brand-2 transition-all duration-300" style={{ width: `${percent}%` }} />
    </div>
  );
}
