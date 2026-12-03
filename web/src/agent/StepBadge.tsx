// Small numbered circle used by the onboarding cards (decorative).
export function StepBadge({ n }: { n: number }) {
  return (
    <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand to-brand-2 text-sm font-semibold text-brand-fg">
      {n}
    </span>
  );
}
