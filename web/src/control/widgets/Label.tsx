// Static text.
export function Label({ text }: { text: string }) {
  return <div className="w-full h-full flex items-center text-sm text-neutral-600 dark:text-neutral-300 select-none">{text}</div>;
}
