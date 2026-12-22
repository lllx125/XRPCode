/**
 * Finds robots on every transport without opening their consoles, so
 * discovery can never interrupt a running program
 * (see `specs/connection.md` → "app/src/connection/discovery.ts").
 *
 * Three independent loops feed one snapshot:
 *  - USB: the XRP serial ports (identified by their USB serial number);
 *  - Bluetooth: `XRP-<short id>` advertisements;
 *  - Wi-Fi: `GET /xrp/status` of every known robot at its last IP.
 */

import type { Peripheral } from "@stoprocent/noble";
import { fetchRobotStatus, type RobotStatus } from "@xrpcode/core";
import { scanXrpDevices } from "./transports/ble.js";
import { listXrpPorts } from "./transports/serial.js";
import type { KnownRobotStore } from "./store.js";

export interface UsbSeen {
  path: string;
  /** The USB serial number when it is a robot id (16 hex characters), else `null`. */
  robotId: string | null;
}

export interface BleSeen {
  address: string;
  /** Device name, `XRP-<short id>`. */
  name: string;
  shortId: string;
  rssi: number;
  /** The noble peripheral, used by the manager to connect. */
  peripheral: Peripheral;
}

export interface WifiSeen {
  /** Address that answered (IP, or `<name>.local`). */
  ip: string;
  status: RobotStatus;
}

export interface DiscoverySnapshot {
  usb: UsbSeen[];
  ble: BleSeen[];
  /** Keyed by robot id. */
  wifi: Map<string, WifiSeen>;
  /** Consecutive failed status probes per robot id (absent = 0). */
  wifiFailures: Map<string, number>;
}

// Timings from the spec.
const USB_INTERVAL_MS = 1_000;
const BLE_SCAN_MS = 5_000;
const BLE_INTERVAL_MS = 15_000;
/** A Bluetooth device not heard from for this long is dropped. */
const BLE_EXPIRE_MS = 20_000;
const WIFI_INTERVAL_MS = 5_000;
/** Failed probe rounds after which a listed robot is dropped (one lost request is common). */
const WIFI_FAILS_BEFORE_DROP = 2;
/** Failed probes after which the `<name>.local` fallback is tried. */
const WIFI_FAILS_BEFORE_LOCAL = 3;
/** The `.local` fallback is tried at most this often per robot. */
const LOCAL_RETRY_MS = 60_000;

const ID_RE = /^[0-9a-f]{16}$/;

/** Internal Bluetooth entry: a `BleSeen` plus when it was last heard. */
interface BleEntry extends BleSeen {
  lastHeard: number;
}

export class Discovery {
  private readonly store: KnownRobotStore;
  private readonly onChange: () => void;
  private readonly listeners = new Set<() => void>();

  private running = false;
  private timers = new Set<NodeJS.Timeout>();

  // Current state.
  private usb: UsbSeen[] = [];
  private ble = new Map<string, BleEntry>();
  private wifi = new Map<string, WifiSeen>();
  private wifiFailures = new Map<string, number>();
  /** Last `.local` attempt per robot id. */
  private lastLocalTry = new Map<string, number>();

  // Bluetooth scanning state.
  private active = false;
  private pauseCount = 0;
  /** The running scan, if any. */
  private scan: { stop(): Promise<void> } | null = null;
  /** When the current periodic scan window ends (0 = no periodic window). */
  private scanWindowEnd = 0;

  /** Comparison key of the last snapshot, to fire `onChange` only on changes. */
  private lastKey = "";

  constructor(store: KnownRobotStore, onChange: () => void) {
    this.store = store;
    this.onChange = onChange;
    // The empty initial state is not a change.
    this.lastKey = this.key();
  }

  /** Adds a change listener (called after the constructor's `onChange`). */
  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.usbLoop();
    void this.bleLoop();
    // The Wi-Fi loop needs the known robots.
    void this.store
      .load()
      .catch(() => undefined)
      .then(() => this.wifiLoop());
  }

  async stop(): Promise<void> {
    this.running = false;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    await this.stopScan();
  }

  /** Continuous Bluetooth scanning while the Connection Panel is open. */
  setActive(active: boolean): void {
    if (this.active === active) return;
    this.active = active;
    void this.updateScan();
  }

  /** Pauses Bluetooth scanning (counted) while a Bluetooth connection opens. */
  pauseBle(paused: boolean): void {
    this.pauseCount = Math.max(0, this.pauseCount + (paused ? 1 : -1));
    void this.updateScan();
  }

  snapshot(): DiscoverySnapshot {
    return {
      usb: this.usb.map((u) => ({ ...u })),
      ble: [...this.ble.values()].map(({ lastHeard: _lastHeard, ...b }) => b),
      wifi: new Map(this.wifi),
      wifiFailures: new Map(this.wifiFailures),
    };
  }

  // -------------------------------------------------------------------------
  // Change detection
  // -------------------------------------------------------------------------

  /** The compared fields of the snapshot (see the spec: no RSSI, no uptime). */
  private key(): string {
    const usb = this.usb.map((u) => [u.path, u.robotId]);
    const ble = [...this.ble.values()].map((b) => [b.address, b.name, b.shortId]).sort();
    const wifi = [...this.wifi.entries()]
      .map(([id, w]) => [id, w.ip, w.status.running, w.status.name, w.status.controller?.clientId ?? null])
      .sort();
    const fails = [...this.wifiFailures.entries()].sort();
    return JSON.stringify([usb, ble, wifi, fails]);
  }

  /** Fires the change listeners if the compared fields changed. */
  private check(): void {
    const key = this.key();
    if (key === this.lastKey) return;
    this.lastKey = key;
    for (const cb of [this.onChange, ...this.listeners]) {
      try {
        cb();
      } catch {
        // A failing listener must not stop discovery.
      }
    }
  }

  /** Runs `fn` after `ms`, unless discovery was stopped. */
  private later(ms: number, fn: () => void): void {
    if (!this.running) return;
    const t = setTimeout(() => {
      this.timers.delete(t);
      if (this.running) fn();
    }, ms);
    this.timers.add(t);
  }

  // -------------------------------------------------------------------------
  // USB loop
  // -------------------------------------------------------------------------

  private async usbLoop(): Promise<void> {
    if (!this.running) return;
    let ports: { path: string; serialNumber: string | null }[];
    try {
      ports = await listXrpPorts();
    } catch {
      ports = [];
    }
    if (!this.running) return;
    this.usb = ports.map((p) => ({
      path: p.path,
      robotId: p.serialNumber && ID_RE.test(p.serialNumber) ? p.serialNumber : null,
    }));
    this.check();
    this.later(USB_INTERVAL_MS, () => void this.usbLoop());
  }

  // -------------------------------------------------------------------------
  // Bluetooth loop
  // -------------------------------------------------------------------------

  /** Opens a periodic 5 s scan window every 15 s. */
  private bleLoop(): void {
    if (!this.running) return;
    this.scanWindowEnd = Date.now() + BLE_SCAN_MS;
    void this.updateScan();
    this.later(BLE_SCAN_MS, () => {
      this.scanWindowEnd = 0;
      this.expireBle();
      void this.updateScan();
    });
    this.later(BLE_INTERVAL_MS, () => this.bleLoop());
  }

  /** Starts or stops the scanner to match `active`, the periodic window and the pause. */
  private async updateScan(): Promise<void> {
    const want = this.running && this.pauseCount === 0 && (this.active || Date.now() < this.scanWindowEnd);
    if (want && !this.scan) {
      this.scan = scanXrpDevices((d) => {
        const address = d.peripheral.address || d.peripheral.id;
        this.ble.set(address, {
          address,
          name: d.name,
          shortId: d.shortId,
          rssi: d.rssi,
          peripheral: d.peripheral,
          lastHeard: Date.now(),
        });
        this.check();
      });
    } else if (!want && this.scan) {
      await this.stopScan();
    }
    this.expireBle();
  }

  private async stopScan(): Promise<void> {
    const scan = this.scan;
    this.scan = null;
    if (scan) await scan.stop().catch(() => undefined);
  }

  /** Drops Bluetooth devices not heard from for 20 s. */
  private expireBle(): void {
    const now = Date.now();
    for (const [address, b] of this.ble) {
      if (now - b.lastHeard > BLE_EXPIRE_MS) this.ble.delete(address);
    }
    this.check();
  }

  // -------------------------------------------------------------------------
  // Wi-Fi loop
  // -------------------------------------------------------------------------

  private async wifiLoop(): Promise<void> {
    if (!this.running) return;
    const robots = this.store.all().filter((r) => r.lastIp);
    // Probe in parallel, so one slow robot does not delay the others.
    await Promise.all(robots.map((r) => this.probe(r.id, r.lastIp as string, r.name)));
    if (!this.running) return;
    // Forget robots that are no longer probed (removed or IP cleared).
    const probed = new Set(robots.map((r) => r.id));
    for (const id of [...this.wifi.keys()]) if (!probed.has(id)) this.wifi.delete(id);
    for (const id of [...this.wifiFailures.keys()]) if (!probed.has(id)) this.wifiFailures.delete(id);
    this.check();
    this.later(WIFI_INTERVAL_MS, () => void this.wifiLoop());
  }

  /** One status probe of a known robot, with the `.local` fallback. */
  private async probe(id: string, ip: string, name: string): Promise<void> {
    let status = await fetchRobotStatus(ip).catch(() => null);
    // A robot that answered last time gets a second try at once (#203).
    if (!status && this.wifi.has(id)) status = await fetchRobotStatus(ip).catch(() => null);
    if (status && status.id === id) {
      this.wifi.set(id, { ip, status });
      this.wifiFailures.delete(id);
      return;
    }
    // No answer, or another robot answered at that IP (ignored).
    const fails = (this.wifiFailures.get(id) ?? 0) + 1;
    if (status || fails >= WIFI_FAILS_BEFORE_DROP) this.wifi.delete(id);
    this.wifiFailures.set(id, fails);
    if (fails < WIFI_FAILS_BEFORE_LOCAL || !name) return;

    // After 3 failures, try the robot's mDNS name once per minute.
    const now = Date.now();
    if (now - (this.lastLocalTry.get(id) ?? 0) < LOCAL_RETRY_MS) return;
    this.lastLocalTry.set(id, now);
    const host = `${name}.local`;
    const local = await fetchRobotStatus(host).catch(() => null);
    if (!local || local.id !== id) return;
    const newIp = local.wifi?.ip || host;
    this.wifi.set(id, { ip: newIp, status: local });
    this.wifiFailures.delete(id);
    const known = this.store.get(id);
    if (known && known.lastIp !== newIp) await this.store.upsert({ ...known, lastIp: newIp }).catch(() => undefined);
  }
}
