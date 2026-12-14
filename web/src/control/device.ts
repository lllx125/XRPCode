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

type FullscreenEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };
type FullscreenDoc = Document & { webkitFullscreenEnabled?: boolean };

/** True when the browser supports Element Fullscreen (false on iPhone Safari, #127). */
export function canFullScreen(): boolean {
  if (typeof document === "undefined") return false;
  const el = document.documentElement as FullscreenEl | null;
  const doc = document as FullscreenDoc;
  const supported = typeof el?.requestFullscreen === "function" || typeof el?.webkitRequestFullscreen === "function";
  const enabled = doc.fullscreenEnabled ?? doc.webkitFullscreenEnabled ?? true;
  return supported && enabled;
}

/** Must be called from a user tap (fullscreen needs a user gesture). */
export async function enterControlMode(el: HTMLElement): Promise<void> {
  try {
    const target = el as FullscreenEl;
    if (typeof target.requestFullscreen === "function") await target.requestFullscreen();
    else await target.webkitRequestFullscreen?.();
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
