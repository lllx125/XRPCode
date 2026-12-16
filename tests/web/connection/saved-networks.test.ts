// Saved Wi-Fi networks (issue #158), against jsdom's localStorage.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  forgetAllNetworks,
  forgetNetwork,
  loadSavedNetworks,
  rememberChoice,
  rememberNetwork,
  setRememberChoice,
} from "@/components/connection/saved-networks";

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Remembers a network at a distinct, increasing fake time. */
function remember(ssid: string, password = "pw") {
  vi.advanceTimersByTime(10);
  rememberNetwork(ssid, password);
}

describe("saved-networks", () => {
  it("round trips and sorts newest first", () => {
    remember("a");
    remember("b");
    expect(loadSavedNetworks().map((n) => n.ssid)).toEqual(["b", "a"]);
  });

  it("remembering the same SSID twice keeps one entry with the new password", () => {
    remember("a", "old");
    remember("a", "new");
    const list = loadSavedNetworks();
    expect(list).toHaveLength(1);
    expect(list[0].password).toBe("new");
  });

  it("keeps at most 20, dropping the oldest", () => {
    for (let i = 0; i < 22; i++) remember(`n${i}`);
    const list = loadSavedNetworks();
    expect(list).toHaveLength(20);
    expect(list.map((n) => n.ssid)).not.toContain("n0");
    expect(list[0].ssid).toBe("n21");
  });

  it("corrupt JSON or malformed entries read as empty / dropped", () => {
    localStorage.setItem("xrpcode.wifi.networks", "{nope");
    expect(loadSavedNetworks()).toEqual([]);
    localStorage.setItem("xrpcode.wifi.networks", JSON.stringify([{ ssid: 1 }, { ssid: "ok", password: "p", lastUsed: 1 }]));
    expect(loadSavedNetworks().map((n) => n.ssid)).toEqual(["ok"]);
  });

  it("forgetNetwork and forgetAllNetworks", () => {
    remember("a");
    remember("b");
    forgetNetwork("a");
    expect(loadSavedNetworks().map((n) => n.ssid)).toEqual(["b"]);
    forgetAllNetworks();
    expect(localStorage.getItem("xrpcode.wifi.networks")).toBeNull();
  });

  it("rememberChoice defaults to true and persists false", () => {
    expect(rememberChoice()).toBe(true);
    setRememberChoice(false);
    expect(rememberChoice()).toBe(false);
    setRememberChoice(true);
    expect(rememberChoice()).toBe(true);
  });

  it("a throwing localStorage makes every function a no-op", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(() => rememberNetwork("a", "p")).not.toThrow();
    expect(() => forgetNetwork("a")).not.toThrow();
    expect(() => forgetAllNetworks()).not.toThrow();
    expect(() => setRememberChoice(false)).not.toThrow();
    expect(loadSavedNetworks()).toEqual([]);
    expect(rememberChoice()).toBe(true);
  });
});
