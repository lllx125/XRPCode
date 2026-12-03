// Small shared UI bits of the Robot setup dialogs (plain Tailwind, theme-aware).
import type { ButtonHTMLAttributes } from "react";

const BASE = "rounded border px-3 py-1.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50";

/** A normal or primary button. */
export function Btn({ primary, className = "", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  const look = primary
    ? "border-blue-600 bg-blue-600 text-white hover:bg-blue-700"
    : "border-neutral-300 hover:bg-neutral-100 dark:border-neutral-600 dark:hover:bg-neutral-800";
  return <button type="button" className={`${BASE} ${look} ${className}`} {...rest} />;
}

/** A red error banner. */
export function ErrorBanner({ children }: { children: React.ReactNode }) {
  return (
    <div role="alert" className="rounded border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200">
      {children}
    </div>
  );
}

/** A simple progress bar (0..100). */
export function Progress({ percent }: { percent: number }) {
  return (
    <div role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="h-3 w-full overflow-hidden rounded bg-neutral-200 dark:bg-neutral-700">
      <div className="h-full bg-blue-600 transition-all" style={{ width: `${percent}%` }} />
    </div>
  );
}
