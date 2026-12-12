/**
 * "Open over Wi-Fi": opens a remembered robot's own page (served by the robot,
 * XRP local) in a new tab and finds out whether it loaded
 * (see `specs/connection.md` -> "web/src/connection/open-wifi.ts").
 *
 * The HTTPS site cannot probe `http://<robot>` itself (mixed content, Private
 * Network Access), so the robot page reports back instead: once it reaches the
 * robot, the robot-page bundle posts `{type: ROBOT_PAGE_LOADED, id, name}` to
 * `window.opener`. We open each candidate address in turn and wait for that
 * message.
 */

/** `type` of the message the robot page posts to its opener once it has loaded. */
export const ROBOT_PAGE_LOADED = "xrp-robot-page-loaded";

export type WifiOpenResult =
  | { ok: true; url: string }
  | { ok: false; reason: "popup_blocked" | "closed" | "timeout" | "other_robot"; tried: string[]; otherName?: string };

/** The remembered robot to open. */
export interface WifiOpenTarget {
  id: string;
  name: string;
  lastIp: string | null;
}

export interface WifiOpenOptions {
  /** Called with each URL as it is tried (the first right after opening). */
  onTry?(url: string): void;
  /** How long to wait for the robot page per candidate address (default 8 s). */
  timeoutMs?: number;
  /** The window that opens the tab and receives the message (tests pass a fake). */
  win?: Window;
}

/** How often to check whether the user closed the robot's tab. */
const CLOSED_POLL_MS = 500;

/**
 * Opens the robot page. Must be called synchronously from a click handler:
 * pop-up blockers only allow `window.open` there.
 */
export function openRobotPageOverWifi(
  target: WifiOpenTarget,
  opts: WifiOpenOptions = {},
): { result: Promise<WifiOpenResult>; cancel(): void } {
  const win = opts.win ?? window;
  const timeoutMs = opts.timeoutMs ?? 8000;
  // Last known IP first (fast, works without mDNS), then the robot's local name.
  const candidates = [target.lastIp ? `http://${target.lastIp}/` : null, `http://${target.name}.local/`].filter(
    (u): u is string => u !== null,
  );
  const tried: string[] = [];

  // No `noopener`: the robot page needs `window.opener` to report back.
  const opened = win.open(candidates[0], "_blank");
  if (!opened) {
    return { result: Promise.resolve({ ok: false, reason: "popup_blocked", tried: [candidates[0]] }), cancel() {} };
  }

  let settle: (r: WifiOpenResult) => void = () => {};
  let done = false;
  let attemptTimer: ReturnType<typeof setTimeout> | null = null;
  let closedTimer: ReturnType<typeof setInterval> | null = null;

  /** Removes every listener and timer; later events are ignored. */
  const cleanup = () => {
    done = true;
    win.removeEventListener("message", onMessage);
    if (attemptTimer) clearTimeout(attemptTimer);
    if (closedTimer) clearInterval(closedTimer);
  };
  const finish = (r: WifiOpenResult) => {
    if (done) return;
    cleanup();
    settle(r);
  };

  function onMessage(e: MessageEvent) {
    // Only the tab we opened counts; any other window's messages are ignored.
    if (e.source !== opened) return;
    const data = e.data as { type?: unknown; id?: unknown; name?: unknown } | null;
    if (!data || data.type !== ROBOT_PAGE_LOADED) return;
    const url = tried[tried.length - 1];
    if (data.id === target.id) finish({ ok: true, url });
    else
      finish({
        ok: false,
        reason: "other_robot",
        tried: [...tried],
        otherName: typeof data.name === "string" ? data.name : undefined,
      });
  }

  /** Waits for the robot page at `candidates[i]`; on timeout moves on to the next one. */
  const attempt = (i: number) => {
    tried.push(candidates[i]);
    opts.onTry?.(candidates[i]);
    attemptTimer = setTimeout(() => {
      if (i + 1 < candidates.length) {
        try {
          // Setting `location.href` of a cross-origin window we opened is allowed.
          opened.location.href = candidates[i + 1];
        } catch {
          /* the tab is gone; the closed check reports it */
        }
        attempt(i + 1);
      } else {
        finish({ ok: false, reason: "timeout", tried: [...tried] });
      }
    }, timeoutMs);
  };

  const result = new Promise<WifiOpenResult>((resolve) => {
    settle = resolve;
  });
  win.addEventListener("message", onMessage);
  closedTimer = setInterval(() => {
    if (opened.closed) finish({ ok: false, reason: "closed", tried: [...tried] });
  }, CLOSED_POLL_MS);
  attempt(0);

  return { result, cancel: cleanup };
}
