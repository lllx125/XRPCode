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
  | { ok: true; url: string; id?: string; name?: string; model?: string }
  | { ok: false; reason: "popup_blocked" | "closed" | "timeout" | "other_robot"; tried: string[]; otherName?: string };

/** The robot to open over Wi-Fi (`id: null` when searching by name without a remembered id). */
export interface WifiOpenTarget {
  id: string | null;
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
  /** Optional host probe (app path): checks status via `fetchRobotStatus` before opening the tab. */
  checkHost?(host: string): Promise<{ id: string; name?: string; model?: string } | null>;
}

/** How often to check whether the user closed the robot's tab. */
const CLOSED_POLL_MS = 500;

const PLACEHOLDER_HTML =
  '<!doctype html><title>XRP: connecting…</title><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;color:#475569"><p>XRP: connecting…</p></body>';

function writePlaceholder(opened: Window): void {
  try {
    const doc = opened.document;
    if (!doc) return;
    doc.open();
    doc.write(PLACEHOLDER_HTML);
    doc.close();
  } catch {
    /* already navigated or cross-origin */
  }
}

function closeTab(opened: Window): void {
  try {
    opened.close?.();
  } catch {
    /* ignore */
  }
}

/**
 * Opens the robot page. Must be called synchronously from a click handler when no `checkHost`
 * is provided: pop-up blockers only allow `window.open` there.
 */
export function openRobotPageOverWifi(
  target: WifiOpenTarget,
  opts: WifiOpenOptions = {},
): { result: Promise<WifiOpenResult>; cancel(): void } {
  const win = opts.win ?? window;
  const timeoutMs = opts.timeoutMs ?? 8000;
  const IPV4 = /^(\d{1,3}\.){3}\d{1,3}$/;
  // Last known IP first (fast, works without mDNS), then the robot's local name (unless already an IP).
  const fallbackHost = IPV4.test(target.name) ? target.name : `${target.name}.local`;
  const hosts = [target.lastIp, fallbackHost].filter((h, idx, arr): h is string => h !== null && arr.indexOf(h) === idx);
  const candidates = hosts.map((h) => `http://${h}/`);
  const tried: string[] = [];

  if (opts.checkHost) {
    let cancelled = false;
    const check = opts.checkHost;
    const result = (async (): Promise<WifiOpenResult> => {
      for (let i = 0; i < hosts.length; i++) {
        if (cancelled) return { ok: false, reason: "closed", tried: [...tried] };
        const url = candidates[i];
        tried.push(url);
        opts.onTry?.(url);
        const status = await check(hosts[i]).catch(() => null);
        if (cancelled) return { ok: false, reason: "closed", tried: [...tried] };
        if (!status) continue;
        if (target.id !== null && status.id !== target.id) {
          return {
            ok: false,
            reason: "other_robot",
            tried: [...tried],
            otherName: typeof status.name === "string" ? status.name : undefined,
          };
        }
        const opened = win.open(url, "_blank");
        if (!opened) return { ok: false, reason: "popup_blocked", tried: [...tried] };
        const res: WifiOpenResult = { ok: true, url, id: status.id };
        if (typeof status.name === "string") res.name = status.name;
        if (typeof status.model === "string") res.model = status.model;
        return res;
      }
      return { ok: false, reason: "timeout", tried: [...tried] };
    })();
    return {
      result,
      cancel() {
        cancelled = true;
      },
    };
  }

  // Open an empty placeholder tab first (no `noopener`: the robot page needs `window.opener`),
  // keep this dialog tab in front, and bring the robot tab forward only once it loads.
  const opened = win.open("", "_blank");
  if (!opened) {
    return { result: Promise.resolve({ ok: false, reason: "popup_blocked", tried: [candidates[0]] }), cancel() {} };
  }
  writePlaceholder(opened);
  try {
    win.focus?.();
  } catch {
    /* ignore */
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
    if (!r.ok && r.reason !== "closed") closeTab(opened);
    settle(r);
  };

  function onMessage(e: MessageEvent) {
    // Only the tab we opened counts; any other window's messages are ignored.
    if (e.source !== opened) return;
    const data = e.data as { type?: unknown; id?: unknown; name?: unknown; model?: unknown } | null;
    if (!data || data.type !== ROBOT_PAGE_LOADED) return;
    const url = tried[tried.length - 1];
    if (target.id === null || data.id === target.id) {
      try {
        opened?.focus?.();
      } catch {
        /* ignore */
      }
      const res: WifiOpenResult = { ok: true, url };
      if (typeof data.id === "string") res.id = data.id;
      if (typeof data.name === "string") res.name = data.name;
      if (typeof data.model === "string") res.model = data.model;
      finish(res);
    } else {
      finish({
        ok: false,
        reason: "other_robot",
        tried: [...tried],
        otherName: typeof data.name === "string" ? data.name : undefined,
      });
    }
  }

  /** Navigates `opened` to `candidates[i]` and waits for it to report loaded; on timeout tries next. */
  const attempt = (i: number) => {
    tried.push(candidates[i]);
    opts.onTry?.(candidates[i]);
    try {
      // Setting `location.href` of a cross-origin window we opened is allowed.
      opened.location.href = candidates[i];
    } catch {
      /* the tab is gone; the closed check reports it */
    }
    attemptTimer = setTimeout(() => {
      if (i + 1 < candidates.length) {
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

  return {
    result,
    cancel() {
      if (!done) closeTab(opened);
      cleanup();
    },
  };
}
