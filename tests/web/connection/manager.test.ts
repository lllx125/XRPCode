// BrowserConnectionManager with FakeRobot transports injected through `deps.createTransport`.
import type { RobotSummary } from "@xrpcode/core";
import { RobotMismatchError } from "@xrpcode/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrowserConnectionManager, getBrowserClientId } from "@/connection/manager";
import type { Environment } from "@/connection/environment";
import { FakeRobot } from "../../core/connection/fake-robot";

const env = (o: Partial<Environment> = {}): Environment => ({
  os: "windows",
  mobile: false,
  webSerial: false,
  webBluetooth: false,
  onRobotPage: false,
  appSupported: true,
  ...o,
});

/** The factory contract: the returned transport is already open. */
const opened = (f: FakeRobot) => async () => {
  await f.transport.open();
  return f.transport;
};

/** In-memory Storage. */
function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

const summaryOf = (over: Partial<RobotSummary> = {}): RobotSummary => ({
  id: null,
  shortId: null,
  name: null,
  model: null,
  transports: { usb: { available: true, detail: "USB port 1" } },
  best: "usb",
  connection: null,
  running: null,
  lastSeen: null,
  ...over,
});

afterEach(() => vi.unstubAllGlobals());

describe("getBrowserClientId", () => {
  it("is stable and stored", () => {
    const s = memoryStorage();
    const a = getBrowserClientId(s);
    expect(a).toBeTruthy();
    expect(getBrowserClientId(s)).toBe(a);
    expect(s.getItem("xrpcode.clientId")).toBe(a);
  });
});

describe("list", () => {
  it("merges granted Bluetooth devices with remembered robots by short id", async () => {
    const fake = new FakeRobot({ kind: "usb" });
    const storage = memoryStorage();
    const mgr = new BrowserConnectionManager(env(), storage, { createTransport: opened(fake) });
    await mgr.connect(summaryOf(), "usb"); // remembers the robot
    await mgr.closeAll();

    vi.stubGlobal("navigator", { ...navigator, bluetooth: { getDevices: async () => [{ name: "XRP-" + fake.shortId }, { name: "Other" }] } });
    const mgr2 = new BrowserConnectionManager(env({ webBluetooth: true }), storage);
    const list = await mgr2.list();
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(fake.id);
    expect(list[0].transports.bluetooth?.available).toBe(true);
    expect(list[0].best).toBe("bluetooth");
    // The last (offline) transport stays remembered but unavailable.
    expect(list[0].transports.usb?.available).toBe(false);
  });
});

describe("granted USB ports after a reboot (#55)", () => {
  it("lists a single new unowned port under the single remembered USB robot", async () => {
    const { XRP_USB_IDS } = await import("@xrpcode/core");
    const fake = new FakeRobot({ kind: "usb" });
    const storage = memoryStorage();
    const mgr = new BrowserConnectionManager(env(), storage, { createTransport: opened(fake) });
    await mgr.connect(summaryOf(), "usb"); // remembers the robot (last transport usb)
    await mgr.closeAll(); // the reboot drops the link

    const port = { getInfo: () => ({ usbVendorId: XRP_USB_IDS[0].vendorId, usbProductId: XRP_USB_IDS[0].productId }) };
    vi.stubGlobal("navigator", { ...navigator, serial: { getPorts: async () => [port], addEventListener: () => undefined } });
    const mgr2 = new BrowserConnectionManager(env({ webSerial: true }), storage);
    let list = await mgr2.list();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: fake.id, name: expect.any(String) });
    expect(list[0].transports.usb).toEqual({ available: true, detail: "USB port 1" });

    // Two unowned ports: ambiguous, so they stay unidentified next to the offline robot.
    vi.stubGlobal("navigator", { ...navigator, serial: { getPorts: async () => [port, { ...port }], addEventListener: () => undefined } });
    list = await new BrowserConnectionManager(env({ webSerial: true }), storage).list();
    expect(list).toHaveLength(3);
  });
});

describe("connect", () => {
  let a: FakeRobot;
  let mgr: BrowserConnectionManager;
  beforeEach(() => {
    a = new FakeRobot({ kind: "usb" });
  });

  it("connects, lists the link and reports the session", async () => {
    mgr = new BrowserConnectionManager(env(), memoryStorage(), { createTransport: opened(a) });
    const session = await mgr.connect(summaryOf(), "usb");
    expect(mgr.session(a.id)).toBe(session);
    const list = await mgr.list();
    expect(list[0].connection).toMatchObject({ transport: "usb", state: "connected" });
    await mgr.closeAll();
  });

  it("reuses the live session when the same robot is connected again over the same transport (#61)", async () => {
    const create = vi.fn(opened(a));
    mgr = new BrowserConnectionManager(env(), memoryStorage(), { createTransport: create });
    const first = await mgr.connect(summaryOf({ id: a.id }), "usb");
    const again = await mgr.connect(summaryOf({ id: a.id }), "usb");
    expect(again).toBe(first);
    expect(create).toHaveBeenCalledTimes(1);
    await mgr.closeAll();
  });

  it("closes the old session only after the new info() matches", async () => {
    const usb = a;
    const ble = new FakeRobot({ id: a.id, kind: "bluetooth" });
    const robots = [usb, ble];
    mgr = new BrowserConnectionManager(env(), memoryStorage(), { createTransport: () => opened(robots.shift()!)() });
    const first = await mgr.connect(summaryOf(), "usb");
    const closed = vi.fn();
    first.onClose(closed);
    const second = await mgr.connect(summaryOf({ id: a.id }), "bluetooth");
    expect(second).not.toBe(first);
    expect(closed).toHaveBeenCalled();
    expect(mgr.session(a.id)).toBe(second);
    await mgr.closeAll();
  });

  it("keeps the old session when the new link is a different robot", async () => {
    const other = new FakeRobot({ id: "aaaaaaaaaaaaaaaa", kind: "bluetooth" });
    const robots = [a, other];
    mgr = new BrowserConnectionManager(env(), memoryStorage(), { createTransport: () => opened(robots.shift()!)() });
    const first = await mgr.connect(summaryOf(), "usb");
    await expect(mgr.connect(summaryOf({ id: a.id }), "bluetooth")).rejects.toBeInstanceOf(RobotMismatchError);
    expect(mgr.session(a.id)).toBe(first);
    expect(first.state).not.toBe("disconnected");
    await mgr.closeAll();
  });
});

describe("refreshInfo after a rename", () => {
  it("updates the listed name and fires a changed event", async () => {
    const a = new FakeRobot({ kind: "usb" });
    a.writeFile("/lib/xrpcode/config.json", JSON.stringify({ name: "alice" }));
    const mgr = new BrowserConnectionManager(env(), memoryStorage(), { createTransport: opened(a) });
    const session = await mgr.connect(summaryOf(), "usb");
    expect((await mgr.list())[0].name).toBe("alice");
    const events: string[] = [];
    mgr.subscribe((e) => events.push(e.type));
    // The robot is renamed (what setName writes), then the tab re-reads the info.
    a.writeFile("/lib/xrpcode/config.json", JSON.stringify({ name: "bob" }));
    await session.refreshInfo();
    expect((await mgr.list())[0].name).toBe("bob");
    expect(events).toContain("changed");
    await mgr.closeAll();
  });
});

describe("openRobotPage", () => {
  it("opens http://<ip>/ for an IP and http://<name>.local/ for a name", () => {
    const navigate = vi.fn();
    const mgr = new BrowserConnectionManager(env(), memoryStorage(), { navigate });
    mgr.openRobotPage("10.49.242.25");
    expect(navigate).toHaveBeenLastCalledWith("http://10.49.242.25/");
    mgr.openRobotPage("Alice Bot");
    expect(navigate).toHaveBeenLastCalledWith("http://alice-bot.local/");
    expect(mgr.recentRobotPages()).toEqual(["alice-bot", "10.49.242.25"]);
  });

  it("caps the recent list at 10, newest first", () => {
    const mgr = new BrowserConnectionManager(env(), memoryStorage(), { navigate: vi.fn() });
    for (let i = 1; i <= 12; i++) mgr.openRobotPage(`10.0.0.${i}`);
    const recent = mgr.recentRobotPages();
    expect(recent).toHaveLength(10);
    expect(recent[0]).toBe("10.0.0.12");
    mgr.openRobotPage("10.0.0.5"); // re-opening moves it to the front without duplicating
    expect(mgr.recentRobotPages()[0]).toBe("10.0.0.5");
    expect(new Set(mgr.recentRobotPages()).size).toBe(10);
  });
});
