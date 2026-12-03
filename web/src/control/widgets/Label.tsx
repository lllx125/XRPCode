// Static text.
export function Label({ text }: { text: string }) {
  return <div className="w-full h-full flex items-center text-sm font-medium text-muted select-none">{text}</div>;
}
