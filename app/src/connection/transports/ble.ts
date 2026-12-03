/**
 * Bluetooth transport of the local app: the official XRP Nordic UART service
 * (console) plus the XPP characteristics, through `@stoprocent/noble`
 * (see `specs/connection.md` → "app/src/connection/transports/ble.ts").
 *
 * Mirrors the website's `webbluetooth.ts`: same characteristics, same
 * one-piece-at-a-time writes (the robot's receive buffer is 250 bytes), same
 * stop-by-reset sequence and reconnect timings.
 */

import type { Characteristic, Noble, Peripheral } from "@stoprocent/noble";
import {
  BaseTransport,
  NUS,
  RobotError,
  RobotTimeoutError,
  XPP,
  shortIdFromBleName,
  utf8Encode,
} from "@xrpcode/core";

// ---------------------------------------------------------------------------
// noble loading
// ---------------------------------------------------------------------------

let noblePromise: Promise<Noble> | null = null;

/**
 * Imports noble on first use. Importing it binds to the OS Bluetooth stack (and
 * prints a warning on machines without an adapter), so the app only pays for
 * that when Bluetooth is actually used.
 */
export function loadNoble(): Promise<Noble> {
  noblePromise ??= import("@stoprocent/noble").then((m) => m.default as Noble);
  return noblePromise;
}

/** noble reports UUIDs lowercase without dashes. */
export function nobleUuid(uuid: string): string {
  return uuid.replace(/-/g, "").toLowerCase();
}

const UUID = {
  service: nobleUuid(NUS.service),
  nusRx: nobleUuid(NUS.rx),
  nusTx: nobleUuid(NUS.tx),
  xppRx: nobleUuid(XPP.rx),
  xppTx: nobleUuid(XPP.tx),
};

// ---------------------------------------------------------------------------
// Timings (same as webbluetooth.ts)
// ---------------------------------------------------------------------------

/** GATT connect timeout. */
const CONNECT_TIMEOUT_MS = 10_000;
/** The official IDE needs ≥ 400 ms after a disconnect before reconnecting. */
const RECONNECT_INTERVAL_MS = 400;
/** Total time allowed for reconnecting after the stop reset. */
const RECONNECT_TOTAL_MS = 10_000;
/** How long to wait for the robot to reset (disconnect) after the stop message. */
const RESET_WAIT_MS = 5_000;
/** Largest console piece: the robot reads 200-byte packets. */
const MAX_PIECE = 200;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Rejects with `RobotTimeoutError(message)` if `p` does not settle within `ms`. */
async function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new RobotTimeoutError(message)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

export class BleTransport extends BaseTransport {
  readonly kind = "bluetooth" as const;
  readonly interruptStopsProgram = false;

  private readonly peripheral: Peripheral;

  // Characteristics of the current open period (`null` while closed).
  private nusRx: Characteristic | null = null;
  private nusTx: Characteristic | null = null;
  private xppRx: Characteristic | null = null;
  private xppTx: Characteristic | null = null;

  /** Removes the listeners attached in `openImpl` (characteristic data, peripheral disconnect). */
  private detach: (() => void) | null = null;
  /** True while `stopByReset()` runs: the expected disconnect closes with `reset`. */
  private stopping = false;
  /** Own write queue for XPP frames, so they never wait behind console writes. */
  private xppTail: Promise<void> = Promise.resolve();

  constructor(peripheral: Peripheral) {
    super();
    this.peripheral = peripheral;
  }

  /** Device address (`peripheral.id` on macOS, where the address is hidden). */
  get address(): string {
    return this.peripheral.address || this.peripheral.id;
  }

  /** Negotiated ATT MTU, `null` before connecting. `mtu < 203` may lose output (bug B1). */
  get mtu(): number | null {
    return this.peripheral.mtu ?? null;
  }

  /** `min(200, mtu - 3)` once connected; 200 before that. */
  get maxWriteChunk(): number {
    const mtu = this.peripheral.mtu;
    return mtu ? Math.min(MAX_PIECE, mtu - 3) : MAX_PIECE;
  }

  protected async openImpl(): Promise<void> {
    const p = this.peripheral;
    if (p.state !== "connected") {
      try {
        await withTimeout(p.connectAsync(), CONNECT_TIMEOUT_MS, "Bluetooth connection timed out");
      } catch (e) {
        // Abandon a pending connection attempt so it cannot complete later.
        if (e instanceof RobotTimeoutError) p.cancelConnect();
        throw e;
      }
    }
    try {
      const { characteristics } = await p.discoverSomeServicesAndCharacteristicsAsync(
        [UUID.service],
        [UUID.nusRx, UUID.nusTx, UUID.xppRx, UUID.xppTx],
      );
      const find = (uuid: string) => characteristics.find((c) => nobleUuid(c.uuid) === uuid) ?? null;
      const nusRx = find(UUID.nusRx);
      const nusTx = find(UUID.nusTx);
      if (!nusRx || !nusTx) throw new RobotError("not_xrp", "This Bluetooth device has no XRP console service");
      this.nusRx = nusRx;
      this.nusTx = nusTx;
      this.xppRx = find(UUID.xppRx);
      this.xppTx = find(UUID.xppTx);

      // Copy each notification into a fresh Uint8Array and deliver it at once,
      // in order (no string concatenation: legacy bug B6).
      const onConsole = (data: Buffer) => this.emitData(new Uint8Array(data));
      const onXpp = (data: Buffer) => this.emitXppData(new Uint8Array(data));
      const onDisconnect = () =>
        this.handleClose(
          this.stopping
            ? { code: "reset", message: "The robot was reset to stop the program" }
            : { code: "device_lost", message: "The Bluetooth connection was lost" },
        );
      nusTx.on("data", onConsole);
      this.xppTx?.on("data", onXpp);
      p.once("disconnect", onDisconnect);
      this.detach = () => {
        nusTx.removeListener("data", onConsole);
        this.xppTx?.removeListener("data", onXpp);
        p.removeListener("disconnect", onDisconnect);
      };
      // The base class calls handleClose before closeImpl for our own close,
      // so detach on every close (also unexpected ones) through onClose.
      const off = this.onClose(() => {
        off();
        this.detachListeners();
      });

      await nusTx.subscribeAsync();
      if (this.xppTx) await this.xppTx.subscribeAsync();
    } catch (e) {
      // Leave the peripheral disconnected so a later open() starts clean.
      this.detachListeners();
      await p.disconnectAsync().catch(() => undefined);
      throw e;
    }
  }

  private detachListeners(): void {
    this.detach?.();
    this.detach = null;
  }

  protected async closeImpl(): Promise<void> {
    this.detachListeners();
    this.nusRx = this.nusTx = this.xppRx = this.xppTx = null;
    await this.peripheral.disconnectAsync().catch(() => undefined);
  }

  /** Console write with response on `NUS.rx`, one piece at a time (base-class queue). */
  protected async writeChunk(piece: Uint8Array): Promise<void> {
    if (!this.nusRx) throw this.closedError();
    await this.nusRx.writeAsync(Buffer.from(piece), false);
  }

  /** Sends one XPP frame on `XPP.rx` (own queue); a no-op if the robot lacks it. */
  writeXpp(frame: Uint8Array): Promise<void> {
    if (!this.isOpen) return Promise.reject(this.closedError());
    const result = this.xppTail.then(async () => {
      if (!this.xppRx) return;
      await this.xppRx.writeAsync(Buffer.from(frame), false);
    });
    this.xppTail = result.catch(() => undefined);
    return result;
  }

  /** The official robot code cannot interrupt a program from Bluetooth input. */
  async interrupt(): Promise<void> {
    throw new RobotError("unsupported", "Bluetooth cannot interrupt a program; use stopByReset()");
  }

  /**
   * Stops a running program the official way: send `##XRPSTOP##`, which makes
   * the robot set `/lib/ble/isrunning` and reset; the transport closes with
   * `reset` (once, per the BaseTransport rule). Then reconnect every 400 ms for
   * up to 10 s. Resolves when the transport is open again.
   */
  async stopByReset(): Promise<void> {
    this.stopping = true;
    try {
      const closed = new Promise<void>((resolve) => {
        const off = this.onClose(() => {
          off();
          resolve();
        });
      });
      // Built from two parts so uploading this file over Bluetooth cannot reset the robot.
      const stopMessage = "##XRPSTOP#" + "#";
      // The robot resets while acknowledging the write: ignore that rejection.
      await this.write(utf8Encode(stopMessage)).catch(() => undefined);
      await withTimeout(closed, RESET_WAIT_MS, "The robot did not reset after the stop message");
    } finally {
      this.stopping = false;
    }

    const deadline = Date.now() + RECONNECT_TOTAL_MS;
    let lastError: unknown = null;
    while (Date.now() < deadline) {
      await sleep(RECONNECT_INTERVAL_MS);
      try {
        await this.open();
        return;
      } catch (e) {
        lastError = e;
      }
    }
    throw new RobotError(
      "reconnect_failed",
      "Could not reconnect after the stop reset" + (lastError instanceof Error ? ": " + lastError.message : ""),
    );
  }
}

// ---------------------------------------------------------------------------
// Scanning
// ---------------------------------------------------------------------------

/** One XRP seen while scanning. */
export interface BleDevice {
  peripheral: Peripheral;
  /** Advertised local name, `XRP-<short id>`. */
  name: string;
  shortId: string;
  rssi: number;
}

/** How long to wait for the adapter to power on before giving up quietly. */
const POWER_ON_TIMEOUT_MS = 3_000;

/**
 * Scans for XRPs (devices whose local name is `XRP-<5 hex>`), reporting every
 * advertisement (duplicates allowed, so RSSI updates arrive). No adapter, an
 * adapter that is off, or a scan error simply means "no devices".
 */
export function scanXrpDevices(onDevice: (d: BleDevice) => void): { stop(): Promise<void> } {
  let stopped = false;
  let noble: Noble | null = null;
  const onDiscover = (p: Peripheral) => {
    if (stopped) return;
    const name = p.advertisement?.localName;
    const shortId = name ? shortIdFromBleName(name) : null;
    if (name && shortId) onDevice({ peripheral: p, name, shortId, rssi: p.rssi });
  };

  const started = (async () => {
    noble = await loadNoble();
    if (stopped) return;
    noble.on("discover", onDiscover);
    if (noble.state !== "poweredOn") await noble.waitForPoweredOnAsync(POWER_ON_TIMEOUT_MS);
    if (stopped) return;
    await noble.startScanningAsync([], true);
  })().catch(() => undefined);

  return {
    async stop() {
      stopped = true;
      await started;
      if (!noble) return;
      noble.removeListener("discover", onDiscover);
      await noble.stopScanningAsync().catch(() => undefined);
    },
  };
}
