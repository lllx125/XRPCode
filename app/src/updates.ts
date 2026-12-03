// Checks GitHub for a newer app release. The app never downloads or installs
// updates itself; the tray only links to the release page.
import pkg from "../package.json";
import { RELEASES_PAGE_URL, RELEASES_URL } from "./constants.js";

export interface LatestRelease {
  version: string;
  url: string;
}

let newer: LatestRelease | null = null;
let firstTimer: NodeJS.Timeout | null = null;
let repeatTimer: NodeJS.Timeout | null = null;

const FIRST_CHECK_MS = 30_000;
const REPEAT_MS = 24 * 60 * 60 * 1000;

/** True when dotted version `a` is greater than `b` (numeric parts only). */
export function isNewer(a: string, b: string): boolean {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return false;
}

/** One request to the GitHub API; every failure is ignored. */
export async function checkOnce(currentVersion: string = pkg.version): Promise<void> {
  try {
    const res = await fetch(RELEASES_URL, {
      headers: { Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return;
    const body = (await res.json()) as { tag_name?: string; html_url?: string };
    const match = /^app-v(\d+(?:\.\d+)*)$/.exec(body.tag_name ?? "");
    if (!match) return;
    newer = isNewer(match[1], currentVersion) ? { version: match[1], url: body.html_url ?? RELEASES_PAGE_URL } : null;
  } catch {
    // Offline, rate limited, ...: try again at the next interval.
  }
}

/** First check 30 s after start, then every 24 h. Timers do not keep the process alive. */
export function startCheck(): void {
  stopCheck();
  firstTimer = setTimeout(() => {
    void checkOnce();
    repeatTimer = setInterval(() => void checkOnce(), REPEAT_MS);
    repeatTimer.unref();
  }, FIRST_CHECK_MS);
  firstTimer.unref();
}

export function stopCheck(): void {
  if (firstTimer) clearTimeout(firstTimer);
  if (repeatTimer) clearInterval(repeatTimer);
  firstTimer = repeatTimer = null;
}

/** The newer release found by the last check, or null. */
export function latest(): LatestRelease | null {
  return newer;
}
