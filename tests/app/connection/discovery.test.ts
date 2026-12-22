// Tests of Discovery with mocked port listing, Bluetooth scanning and status probes
// (specs/connection.md → "tests/app/connection/discovery.test.ts").
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RobotStatus } from "@xrpcode/core";

const m = vi.hoisted(() => ({
  ports: [] as { path: string; serialNumber: string | null }[],
  onDevice: null as null | ((d: unknown) => void),
  scans: 0,
  scanStops: 0,
  status: new Map<string, unknown>(),
  probes: [] as string[],
  constructed: [] as string[],
}));

vi.mock("../../../app/src/connection/transports/serial", () => ({
  listXrpPorts: vi.fn(async () => m.ports),
  SerialTransport: vi.fn(() => m.constructed.push("serial")),
}));
vi.mock("../../../app/src/connection/transports/ble", () => ({
  scanXrpDevices: vi.fn((cb: (d: unknown) => void) => {
    m.scans++;
    m.onDevice = cb;
    return {
      stop: async () => {
        m.scanStops++;
        m.onDevice = null;
      },
    };
  }),
  BleTransport: vi.fn(() => m.constructed.push("ble")),
}));
vi.mock("@xrpcode/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@xrpcode/core")>()),
  fetchRobotStatus: vi.fn(async (host: string) => {
    m.probes.push(host);
    return m.status.get(host) ?? null;
  }),
  WebSocketTransport: vi.fn(() => m.constructed.push("ws")),
}));

import { Discovery } from "../../../app/src/connection/discovery";
import type { KnownRobot, KnownRobotStore } from "../../../app/src/connection/store";

const ID = "bd545c596a4d500a";

function status(id: string, over: Partial<RobotStatus> = {}): RobotStatus {
  return {
    id,
    shortId: id.slice(11),
    name: "robo",
    model: "XRP",
    firmware: "1.25.0",
    xrplib: "2.1.4",
    service: "1",
    wifi: { ssid: "net", ip: "10.0.0.9", rssi: -50 },
    controller: null,
    running: false,
    uptimeMs: 1,
    ...over,
  };
}

/** A store with the given known robots (only what Discovery uses). */
function fakeStore(robots: Partial<KnownRobot>[]): KnownRobotStore {
  const list = robots.map((r) => ({ id: ID, shortId: "d500a", name: "robo", lastIp: null, ...r }) as KnownRobot);
  return {
    load: async () => new Map(list.map((r) => [r.id, r])),
    all: () => list,
    get: (id: string) => list.find((r) => r.id === id) ?? null,
    upsert: vi.fn(async (r: KnownRobot) => {
      const i = list.findIndex((x) => x.id === r.id);
      list[i] = r;
    }),
  } as unknown as KnownRobotStore;
}

beforeEach(() => {
  vi.useFakeTimers();
  m.ports = [];
  m.onDevice = null;
  m.scans = m.scanStops = 0;
  m.status.clear();
  m.probes = [];
  m.constructed = [];
});
afterEach(() => vi.useRealTimers());

describe("Discovery", () => {
  it("identifies USB ports by a 16-hex serial and leaves others unidentified", async () => {
    m.ports = [
      { path: "/dev/a", serialNumber: ID },
      { path: "/dev/b", serialNumber: null },
      { path: "/dev/c", serialNumber: "e66038b7134a2b2" },
    ];
    const d = new Discovery(fakeStore([]), () => undefined);
    d.start();
    await vi.advanceTimersByTimeAsync(10);
    expect(d.snapshot().usb).toEqual([
      { path: "/dev/a", robotId: ID },
      { path: "/dev/b", robotId: null },
      { path: "/dev/c", robotId: null },
    ]);
    await d.stop();
  });

  it("gives Bluetooth devices their short id; expires them; pauseBle stops scanning", async () => {
    const d = new Discovery(fakeStore([]), () => undefined);
    d.start();
    await vi.advanceTimersByTimeAsync(10);
    expect(m.scans).toBe(1);
    m.onDevice!({ peripheral: { address: "aa:bb", id: "aabb" }, name: "XRP-0c85e", shortId: "0c85e", rssi: -60 });
    expect(d.snapshot().ble.map((b) => [b.address, b.shortId, b.name])).toEqual([["aa:bb", "0c85e", "XRP-0c85e"]]);
    // The periodic window ends after 5 s.
    await vi.advanceTimersByTimeAsync(5_000);
    expect(m.scanStops).toBe(1);
    // Active scanning, then a pause stops it.
    d.setActive(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(m.scans).toBe(2);
    d.pauseBle(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(m.scanStops).toBe(2);
    d.pauseBle(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(m.scans).toBe(3);
    // Not heard for 20 s → dropped.
    d.setActive(false);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(d.snapshot().ble).toEqual([]);
    await d.stop();
  });

  it("ignores a Wi-Fi status whose id differs from the known robot", async () => {
    m.status.set("10.0.0.5", status("0000000000000001"));
    const d = new Discovery(fakeStore([{ lastIp: "10.0.0.5" }]), () => undefined);
    d.start();
    await vi.advanceTimersByTimeAsync(10);
    expect(d.snapshot().wifi.size).toBe(0);
    expect(d.snapshot().wifiFailures.get(ID)).toBe(1);
    m.status.set("10.0.0.5", status(ID));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(d.snapshot().wifi.get(ID)?.ip).toBe("10.0.0.5");
    expect(d.snapshot().wifiFailures.has(ID)).toBe(false);
    await d.stop();
  });

  it("keeps a Wi-Fi robot after one failed round and drops it after two (#203)", async () => {
    m.status.set("10.0.0.5", status(ID));
    const d = new Discovery(fakeStore([{ lastIp: "10.0.0.5" }]), () => undefined);
    d.start();
    await vi.advanceTimersByTimeAsync(10);
    expect(m.probes).toHaveLength(1);
    m.status.clear();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(m.probes).toHaveLength(3); // a listed robot gets a second try at once
    expect(d.snapshot().wifi.has(ID)).toBe(true);
    expect(d.snapshot().wifiFailures.get(ID)).toBe(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(d.snapshot().wifi.has(ID)).toBe(false);
    await d.stop();
  });

  it("tries <name>.local after 3 failed probes and updates lastIp", async () => {
    const store = fakeStore([{ lastIp: "10.0.0.5" }]);
    m.status.set("robo.local", status(ID, { wifi: { ssid: "n", ip: "10.0.0.77", rssi: -40 } }));
    const d = new Discovery(store, () => undefined);
    d.start();
    await vi.advanceTimersByTimeAsync(10_010); // probes at 0, 5 s, 10 s
    expect(m.probes.filter((h) => h === "robo.local")).toHaveLength(1);
    expect(d.snapshot().wifi.get(ID)?.ip).toBe("10.0.0.77");
    expect(store.upsert).toHaveBeenCalledWith(expect.objectContaining({ lastIp: "10.0.0.77" }));
    await d.stop();
  });

  it("calls onChange only when the snapshot changes", async () => {
    m.ports = [{ path: "/dev/a", serialNumber: ID }];
    const onChange = vi.fn();
    const sub = vi.fn();
    const d = new Discovery(fakeStore([]), onChange);
    d.subscribe(sub);
    d.start();
    await vi.advanceTimersByTimeAsync(10);
    expect(onChange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3_000); // three more identical USB polls
    expect(onChange).toHaveBeenCalledTimes(1);
    m.onDevice!({ peripheral: { address: "aa", id: "aa" }, name: "XRP-0c85e", shortId: "0c85e", rssi: -60 });
    expect(onChange).toHaveBeenCalledTimes(2);
    m.onDevice!({ peripheral: { address: "aa", id: "aa" }, name: "XRP-0c85e", shortId: "0c85e", rssi: -70 }); // RSSI only
    expect(onChange).toHaveBeenCalledTimes(2);
    m.ports = [];
    await vi.advanceTimersByTimeAsync(1_000);
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(sub).toHaveBeenCalledTimes(3);
    await d.stop();
  });

  it("never opens a transport", async () => {
    m.ports = [{ path: "/dev/a", serialNumber: ID }];
    m.status.set("10.0.0.5", status(ID));
    const d = new Discovery(fakeStore([{ lastIp: "10.0.0.5" }]), () => undefined);
    d.start();
    d.setActive(true);
    await vi.advanceTimersByTimeAsync(30_000);
    m.onDevice?.({ peripheral: { address: "aa", id: "aa" }, name: "XRP-0c85e", shortId: "0c85e", rssi: -60 });
    expect(m.constructed).toEqual([]);
    await d.stop();
  });
});
