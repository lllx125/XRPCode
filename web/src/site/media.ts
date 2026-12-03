// React hook for CSS media queries (specs/site.md -> "web/src/site/routes.ts").
import { useEffect, useState } from "react";

/** `matchMedia(query).matches`, kept current on its `change` event; false without `matchMedia`. */
export function useMediaQuery(query: string): boolean {
  const read = () => typeof window !== "undefined" && !!window.matchMedia?.(query).matches;
  const [matches, setMatches] = useState(read);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const onChange = () => setMatches(mq.matches);
    onChange();
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, [query]);
  return matches;
}
