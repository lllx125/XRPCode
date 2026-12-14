// Tiny observable flag: "the Pyright worker failed to start" (issue #87). The editor shows a
// "Python checks unavailable" note while it is set; editing itself keeps working.
let unavailable = false;
const listeners = new Set<() => void>();

/** Called by `lsp-client.ts` when the Pyright worker raised an `error` event before answering. */
export function markPythonChecksUnavailable(): void {
  if (unavailable) return;
  unavailable = true;
  listeners.forEach((l) => l());
}

export function pythonChecksUnavailable(): boolean {
  return unavailable;
}

/** `useSyncExternalStore`-style subscription; returns the unsubscribe function. */
export function subscribePythonChecks(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
