// Phone "controller mode": fullscreen, landscape lock and screen wake lock.

/** True on phones and tablets (touch-first devices); the panel then shows **Start controller**. */
export function isMobileDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
}

let wakeLock: WakeLockSentinel | null = null;
let wantLock = false;

async function requestWakeLock(): Promise<void> {
  try {
    wakeLock = (await navigator.wakeLock?.request("screen")) ?? null;
  } catch {
    wakeLock = null; // unsupported or refused (low battery): not fatal
  }
}

/** The browser drops the wake lock when the page is hidden; take it again when visible. */
function onVisible(): void {
  if (wantLock && document.visibilityState === "visible") void requestWakeLock();
}

/** Must be called from a user tap (fullscreen needs a user gesture). */
export async function enterControlMode(el: HTMLElement): Promise<void> {
  try {
    await el.requestFullscreen?.();
  } catch {
    /* refused: continue without fullscreen */
  }
  try {
    // Not available everywhere (e.g. iOS); ignored there.
    await (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> })?.lock?.("landscape");
  } catch {
    /* ignore */
  }
  wantLock = true;
  document.addEventListener("visibilitychange", onVisible);
  await requestWakeLock();
}

/** Releases fullscreen, orientation lock and wake lock. */
export async function exitControlMode(): Promise<void> {
  wantLock = false;
  document.removeEventListener("visibilitychange", onVisible);
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
  } catch {
    /* ignore */
  }
  try {
    screen.orientation?.unlock?.();
  } catch {
    /* ignore */
  }
  try {
    await wakeLock?.release();
  } catch {
    /* ignore */
  }
  wakeLock = null;
}
