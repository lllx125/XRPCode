// Shared fakes for the app Connection tests: transports backed by FakeRobot
// (tests/core/connection/fake-robot.ts) and a scriptable Discovery.
// Test files route the transport modules here with
//   vi.mock(".../transports/serial", async () => (await import("./_fakes")).serialMock)
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi } from "vitest";
import { FakeRobot } from "../../core/connection/fake-robot";
import { RobotBusyError, type RobotStatus, type TransportKind } from "@xrpcode/core";
import type { Discovery, DiscoverySnapshot } from "../../../app/src/connection/discovery";
import { KnownRobotStore } from "../../../app/src/connection/store";

export const ID = "bd545c596a4d500a";
export const ID2 = "e66038b7134a2b2c";

/** Fake robots by link address: USB path, Bluetooth address or Wi-Fi host. */
export const robots = new Map<string, FakeRobot>();
/** Wi-Fi hosts whose lease is held by another client (open fails with `busy` unless takeover). */
export const busyHosts = new Set<string>();

function transportFor(address: string) {
  const r = robots.get(address);
  if (!r) throw new Error("No fake robot at " + address);
  return r.transport;
}

export const serialMock = {
  SerialTransport: vi.fn(function (path: string) {
    return transportFor(path);
  }),
  listXrpPorts: vi.fn(async () => []),
};

export const bleMock = {
  BleTransport: vi.fn(function (p: { address: string }) {
    return transportFor(p.address);
  }),
  scanXrpDevices: vi.fn(() => ({ stop: async () => undefined })),
};

/**
 * Stand-in for core's `WebSocketTransport` constructor. The `@xrpcode/core`
 * mock cannot import this file (it imports FakeRobot, which imports the mocked
 * core: a cycle), so the test file's mock factory calls it through globalThis:
 *
 *   vi.mock("@xrpcode/core", async (importOriginal) => ({
 *     ...(await importOriginal()),
 *     WebSocketTransport: vi.fn(function (o) { return (globalThis as any).__fakeWebSocketTransport(o); }),
 *   }));
 */
function fakeWebSocketTransport(opts: { host: string; takeover?: boolean }) {
  const t = transportFor(opts.host) as ReturnType<typeof transportFor> & { markLost?: () => void };
  if (busyHosts.has(opts.host) && !opts.takeover) t.failNextOpen = new RobotBusyError("busy");
  t.markLost = () => robots.get(opts.host)!.disconnect("device_lost");
  return t;
}
(globalThis as Record<string, unknown>).__fakeWebSocketTransport = fakeWebSocketTransport;

/** Adds a fake robot reachable over `kind` at `address`. */
export function addRobot(kind: TransportKind, address: string, id = ID, opts: Record<string, unknown> = {}): FakeRobot {
  const r = new FakeRobot({ id, kind, host: address, ...opts });
  robots.set(address, r);
  return r;
}

export function status(id: string, over: Partial<RobotStatus> = {}): RobotStatus {
  return {
    id,
    shortId: id.slice(11, 16),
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

/** A Discovery whose snapshot the test sets directly. */
export class FakeDiscovery {
  snap: DiscoverySnapshot = { usb: [], ble: [], wifi: new Map(), wifiFailures: new Map() };
  active = false;
  pauses = 0;
  private cbs = new Set<() => void>();
  subscribe(cb: () => void) {
    this.cbs.add(cb);
    return () => this.cbs.delete(cb);
  }
  snapshot(): DiscoverySnapshot {
    return this.snap;
  }
  /** Changes the snapshot and notifies like the real Discovery. */
  set(p: Partial<DiscoverySnapshot>) {
    this.snap = { ...this.snap, ...p };
    for (const cb of this.cbs) cb();
  }
  setActive(a: boolean) {
    this.active = a;
  }
  pauseBle(p: boolean) {
    this.pauses += p ? 1 : 0;
  }
  start() {}
  async stop() {}
  asDiscovery(): Discovery {
    return this as unknown as Discovery;
  }
}

export const usbSeen = (path: string, robotId: string | null = ID) => ({ path, robotId });
export const bleSeen = (address: string, shortId = ID.slice(11, 16)) => ({
  address,
  name: "XRP-" + shortId,
  shortId,
  rssi: -50,
  peripheral: { address, id: address } as never,
});
export const wifiMap = (ip: string, id = ID) => new Map([[id, { ip, status: status(id) }]]);

export async function tempStore(): Promise<KnownRobotStore> {
  const dir = await mkdtemp(join(tmpdir(), "xrpcode-conn-"));
  const s = new KnownRobotStore(join(dir, "robots.json"));
  await s.load();
  return s;
}

/** Polls `cond` until true (or fails after `ms`). */
export async function until(cond: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("Timed out waiting for condition");
    await new Promise((r) => setTimeout(r, 5));
  }
}

export function reset(): void {
  robots.clear();
  busyHosts.clear();
}
