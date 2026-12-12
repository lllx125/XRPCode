// openRobotPageOverWifi with a fake window and fake timers (specs/connection.md ->
// "tests/web/connection/open-wifi.test.ts").
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ROBOT_PAGE_LOADED, openRobotPageOverWifi } from "@/connection/open-wifi";

/** A fake opener window: records `open`, dispatches `message` events, holds the opened tab. */
function fakeWin(openReturnsNull = false) {
  const target = new EventTarget();
  const opened = { closed: false, location: { href: "" } };
  const open = vi.fn((url: string) => {
    if (openReturnsNull) return null;
    opened.location.href = url;
    return opened;
  });
  const win = {
    open,
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
  } as unknown as Window;
  /** Simulates a `postMessage` from `source` (the opened tab by default). */
  const post = (data: unknown, source: unknown = opened) => {
    const e = new MessageEvent("message", { data });
    Object.defineProperty(e, "source", { value: source });
    target.dispatchEvent(e);
  };
  return { win, open, opened, post };
}

const target = { id: "robot1", name: "arkart", lastIp: "10.0.0.7" };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("openRobotPageOverWifi", () => {
  it("resolves ok when the opened tab reports the target id", async () => {
    const f = fakeWin();
    const onTry = vi.fn();
    const h = openRobotPageOverWifi(target, { win: f.win, onTry });
    expect(f.open).toHaveBeenCalledWith("http://10.0.0.7/", "_blank");
    expect(onTry).toHaveBeenCalledWith("http://10.0.0.7/");
    f.post({ type: ROBOT_PAGE_LOADED, id: "robot1", name: "arkart" });
    await expect(h.result).resolves.toEqual({ ok: true, url: "http://10.0.0.7/" });
  });

  it("reports other_robot when the address now belongs to another robot", async () => {
    const f = fakeWin();
    const h = openRobotPageOverWifi(target, { win: f.win });
    f.post({ type: ROBOT_PAGE_LOADED, id: "robot2", name: "test" });
    await expect(h.result).resolves.toMatchObject({ ok: false, reason: "other_robot", otherName: "test" });
  });

  it("ignores messages from other windows, falls back to .local, then times out", async () => {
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
  });

  it("starts with .local when no IP is remembered", () => {
    const f = fakeWin();
    openRobotPageOverWifi({ ...target, lastIp: null }, { win: f.win }).cancel();
    expect(f.open).toHaveBeenCalledWith("http://arkart.local/", "_blank");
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
});
