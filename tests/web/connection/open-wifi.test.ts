// openRobotPageOverWifi with a fake window and fake timers (specs/connection.md ->
// "tests/web/connection/open-wifi.test.ts").
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ROBOT_PAGE_LOADED, openRobotPageOverWifi } from "@/connection/open-wifi";

/** A fake opener window: records `open`, dispatches `message` events, holds the opened tab. */
function fakeWin(openReturnsNull = false) {
  const target = new EventTarget();
  let written = "";
  const opened = {
    closed: false,
    location: { href: "" },
    focus: vi.fn(),
    close: vi.fn(() => {
      opened.closed = true;
    }),
    document: {
      open: vi.fn(),
      write: vi.fn((html: string) => {
        written += html;
      }),
      close: vi.fn(),
    },
  };
  const open = vi.fn((url: string) => {
    if (openReturnsNull) return null;
    opened.location.href = url;
    return opened;
  });
  const win = {
    open,
    focus: vi.fn(),
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
  } as unknown as Window;
  /** Simulates a `postMessage` from `source` (the opened tab by default). */
  const post = (data: unknown, source: unknown = opened) => {
    const e = new MessageEvent("message", { data });
    Object.defineProperty(e, "source", { value: source });
    target.dispatchEvent(e);
  };
  return { win, open, opened, post, placeholderHtml: () => written };
}

const target = { id: "robot1", name: "arkart", lastIp: "10.0.0.7" };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("openRobotPageOverWifi", () => {
  it("opens a connecting placeholder behind the dialog, then focuses the tab when the target id reports loaded", async () => {
    const f = fakeWin();
    const onTry = vi.fn();
    const h = openRobotPageOverWifi(target, { win: f.win, onTry });
    expect(f.open).toHaveBeenCalledWith("", "_blank");
    expect(f.placeholderHtml()).toContain("XRP: connecting…");
    expect(f.win.focus).toHaveBeenCalledTimes(1);
    expect(f.opened.location.href).toBe("http://10.0.0.7/");
    expect(onTry).toHaveBeenCalledWith("http://10.0.0.7/");
    expect(f.opened.focus).not.toHaveBeenCalled();

    f.post({ type: ROBOT_PAGE_LOADED, id: "robot1", name: "arkart" });
    await expect(h.result).resolves.toEqual({ ok: true, url: "http://10.0.0.7/", id: "robot1", name: "arkart" });
    expect(f.opened.focus).toHaveBeenCalledTimes(1);
  });

  it("reports other_robot and closes the tab when the address belongs to another robot", async () => {
    const f = fakeWin();
    const h = openRobotPageOverWifi(target, { win: f.win });
    f.post({ type: ROBOT_PAGE_LOADED, id: "robot2", name: "test" });
    await expect(h.result).resolves.toMatchObject({ ok: false, reason: "other_robot", otherName: "test" });
    expect(f.opened.close).toHaveBeenCalledTimes(1);
  });

  it("ignores messages from other windows, falls back to .local, then times out and closes the tab", async () => {
    const f = fakeWin();
    const onTry = vi.fn();
    const h = openRobotPageOverWifi(target, { win: f.win, onTry });
    f.post({ type: ROBOT_PAGE_LOADED, id: "robot1" }, {}); // another source: ignored
    await vi.advanceTimersByTimeAsync(8000);
    expect(f.opened.location.href).toBe("http://arkart.local/");
    expect(onTry).toHaveBeenLastCalledWith("http://arkart.local/");
    await vi.advanceTimersByTimeAsync(8000);
    await expect(h.result).resolves.toEqual({
      ok: false,
      reason: "timeout",
      tried: ["http://10.0.0.7/", "http://arkart.local/"],
    });
    expect(f.opened.close).toHaveBeenCalledTimes(1);
  });

  it("starts with .local when no IP is remembered and closes the tab on cancel", () => {
    const f = fakeWin();
    openRobotPageOverWifi({ ...target, lastIp: null }, { win: f.win }).cancel();
    expect(f.open).toHaveBeenCalledWith("", "_blank");
    expect(f.opened.location.href).toBe("http://arkart.local/");
    expect(f.opened.close).toHaveBeenCalledTimes(1);
  });

  it("reports popup_blocked when open returns null", async () => {
    const f = fakeWin(true);
    await expect(openRobotPageOverWifi(target, { win: f.win }).result).resolves.toMatchObject({
      ok: false,
      reason: "popup_blocked",
    });
  });

  it("reports closed when the tab is closed", async () => {
    const f = fakeWin();
    const h = openRobotPageOverWifi(target, { win: f.win });
    f.opened.closed = true;
    await vi.advanceTimersByTimeAsync(500);
    await expect(h.result).resolves.toMatchObject({ ok: false, reason: "closed" });
  });

  it("with checkHost (app path), checks candidates before opening and opens only on match", async () => {
    const f = fakeWin();
    const checkHost = vi.fn(async (host: string) => (host === "arkart.local" ? { id: "robot1", name: "arkart" } : null));
    const h = openRobotPageOverWifi(target, { win: f.win, checkHost });
    expect(f.open).not.toHaveBeenCalled();
    await expect(h.result).resolves.toEqual({ ok: true, url: "http://arkart.local/", id: "robot1", name: "arkart" });
    expect(checkHost).toHaveBeenNthCalledWith(1, "10.0.0.7");
    expect(checkHost).toHaveBeenNthCalledWith(2, "arkart.local");
    expect(f.open).toHaveBeenCalledTimes(1);
    expect(f.open).toHaveBeenCalledWith("http://arkart.local/", "_blank");
  });

  it("accepts any robot when target.id is null (Search by name, #116)", async () => {
    const f = fakeWin();
    const h = openRobotPageOverWifi({ id: null, name: "arkart", lastIp: null }, { win: f.win });
    f.post({ type: ROBOT_PAGE_LOADED, id: "any-id", name: "arkart" });
    await expect(h.result).resolves.toEqual({ ok: true, url: "http://arkart.local/", id: "any-id", name: "arkart" });
  });
});
