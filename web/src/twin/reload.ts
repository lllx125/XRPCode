// Tells the twin on screen that the robot's twin.json was changed by someone else (the
// agent, #188), so it reads the file again. See specs/digital-twin.md -> reload.ts.

const listeners = new Set<(robotId: string) => void>();

/** No twin on screen → nothing happens: the next visit reads the file anyway. */
export function requestTwinReload(robotId: string): void {
  listeners.forEach((listener) => listener(robotId));
}

/** Returns the function that stops listening. */
export function onTwinReload(listener: (robotId: string) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
