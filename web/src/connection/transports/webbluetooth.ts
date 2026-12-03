/**
 * Bluetooth LE console through Web Bluetooth: the official Nordic UART service
 * (see `specs/connection.md` -> "webbluetooth.ts").
 */
import { BaseTransport, NUS, RobotError, XPP, sleep, utf8Encode } from "@xrpcode/core";

/** The subset of the Web Bluetooth API used here (no TypeScript DOM types for it). */
export interface BluetoothCharacteristicLike {
  value?: DataView | null;
  writeValueWithResponse(value: BufferSource): Promise<void>;
  startNotifications(): Promise<unknown>;
  stopNotifications?(): Promise<unknown>;
  addEventListener(type: "characteristicvaluechanged", cb: (ev: unknown) => void): void;
  removeEventListener(type: "characteristicvaluechanged", cb: (ev: unknown) => void): void;
}
export interface BluetoothServiceLike {
  getCharacteristic(uuid: string): Promise<BluetoothCharacteristicLike>;
}
export interface BluetoothServerLike {
  readonly connected: boolean;
  connect(): Promise<BluetoothServerLike>;
  disconnect(): void;
  getPrimaryService(uuid: string): Promise<BluetoothServiceLike>;
}
export interface BluetoothDeviceLike {
  readonly name?: string;
  readonly gatt?: BluetoothServerLike;
  addEventListener(type: "gattserverdisconnected", cb: () => void): void;
  removeEventListener(type: "gattserverdisconnected", cb: () => void): void;
}
interface BluetoothLike {
  requestDevice(opts: unknown): Promise<BluetoothDeviceLike>;
  getDevices?(): Promise<BluetoothDeviceLike[]>;
}

const CONNECT_TIMEOUT_MS = 10_000;
const RECONNECT_INTERVAL_MS = 400;

/**
 * The official stop message, built from two parts so that uploading THIS file
 * over Bluetooth can never contain the full marker and reset the robot.
 */
const STOP_MESSAGE = "##XRPSTOP#" + "#";

/** Copies the bytes of a notification (the browser reuses its buffer). */
function copyBytes(view: DataView): Uint8Array {
  return new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new RobotError("timeout", what + " timed out")), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

export class WebBluetoothTransport extends BaseTransport {
  readonly kind = "bluetooth" as const;
  readonly maxWriteChunk = 200;
  readonly interruptStopsProgram = false;

  private nusRx: BluetoothCharacteristicLike | null = null;
  private nusTx: BluetoothCharacteristicLike | null = null;
  private xppRx: BluetoothCharacteristicLike | null = null;
  private xppTx: BluetoothCharacteristicLike | null = null;
  /** True while `stopByReset` runs: a GATT disconnect then means `reset`. */
  private stopping = false;
  /** Tail of the XPP write queue (separate from console writes). */
  private xppTail: Promise<void> = Promise.resolve();

  constructor(readonly device: BluetoothDeviceLike) {
    super();
    // Registered once: a re-open after a reset keeps the same listener.
    device.addEventListener("gattserverdisconnected", () => {
      this.handleClose(
        this.stopping
          ? { code: "reset", message: "The robot was reset to stop the program" }
          : { code: "device_lost", message: "The Bluetooth connection was lost" },
      );
    });
  }

  private readonly onTx = (ev: unknown): void => {
    const c = (ev as { target?: { value?: DataView | null } }).target;
    if (c?.value) this.emitData(copyBytes(c.value));
  };
  private readonly onXppTx = (ev: unknown): void => {
    const c = (ev as { target?: { value?: DataView | null } }).target;
    if (c?.value) this.emitXppData(copyBytes(c.value));
  };

  protected async openImpl(): Promise<void> {
    const gatt = this.device.gatt;
    if (!gatt) throw new RobotError("unsupported", "This Bluetooth device has no GATT server");
    const server = await withTimeout(gatt.connect(), CONNECT_TIMEOUT_MS, "Bluetooth connect");
    const service = await server.getPrimaryService(NUS.service);
    this.nusRx = await service.getCharacteristic(NUS.rx);
    this.nusTx = await service.getCharacteristic(NUS.tx);
    this.nusTx.addEventListener("characteristicvaluechanged", this.onTx);
    await this.nusTx.startNotifications();

    // The XPP characteristics exist only with XRPLib >= 2.2.1 firmware; optional.
    try {
      this.xppRx = await service.getCharacteristic(XPP.rx);
      this.xppTx = await service.getCharacteristic(XPP.tx);
      this.xppTx.addEventListener("characteristicvaluechanged", this.onXppTx);
      await this.xppTx.startNotifications();
    } catch {
      this.xppRx = null;
      this.xppTx = null;
    }
  }

  protected async closeImpl(): Promise<void> {
    this.nusTx?.removeEventListener("characteristicvaluechanged", this.onTx);
    this.xppTx?.removeEventListener("characteristicvaluechanged", this.onXppTx);
    this.device.gatt?.disconnect();
  }

  /** One piece at a time: the robot's receive buffer holds only 250 bytes. */
  protected async writeChunk(piece: Uint8Array): Promise<void> {
    if (!this.nusRx) throw this.closedError();
    await this.nusRx.writeValueWithResponse(piece as BufferSource);
  }

  /** XPP frames use their own queue so they do not wait behind console writes. */
  writeXpp(frame: Uint8Array): Promise<void> {
    const ch = this.xppRx;
    if (!ch) return Promise.resolve(); // robot lacks the characteristic: no-op
    const result = this.xppTail.then(() => ch.writeValueWithResponse(frame as BufferSource));
    this.xppTail = result.catch(() => undefined);
    return result;
  }

  /** The official robot code cannot interrupt a program from Bluetooth input. */
  async interrupt(): Promise<void> {
    throw new RobotError("unsupported", "Bluetooth cannot interrupt a program; use stopByReset()");
  }

  /**
   * Sends the official stop message: the robot flags `/lib/ble/isrunning`
   * and resets 50 ms later. The transport closes with `reset` (once, by the
   * BaseTransport convention) and is re-opened here.
   */
  async stopByReset(): Promise<void> {
    this.stopping = true;
    try {
      try {
        await this.nusRx?.writeValueWithResponse(utf8Encode(STOP_MESSAGE) as BufferSource);
      } catch {
        // The disconnect can reject the write; the reset still happens.
      }
      // Wait for the `reset` close if it has not been reported yet.
      const deadline = Date.now() + CONNECT_TIMEOUT_MS;
      while (this.isOpen && Date.now() < deadline) await sleep(50);
    } finally {
      this.stopping = false;
    }

    // Reconnect: the official IDE needs >= 400 ms after a disconnect.
    const deadline = Date.now() + CONNECT_TIMEOUT_MS;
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
    throw lastError instanceof Error ? lastError : new RobotError("timeout", "The robot did not come back after reset");
  }
}

function bluetooth(): BluetoothLike | undefined {
  return (navigator as Navigator & { bluetooth?: BluetoothLike }).bluetooth;
}

/** Opens the browser's Bluetooth chooser for `XRP-*` devices. */
export async function requestXrpDevice(): Promise<BluetoothDeviceLike> {
  const bt = bluetooth();
  if (!bt) throw new RobotError("unsupported", "Web Bluetooth is not available in this browser");
  try {
    return await bt.requestDevice({ filters: [{ namePrefix: "XRP-" }], optionalServices: [NUS.service] });
  } catch {
    throw new RobotError("cancelled", "No Bluetooth device was selected");
  }
}

/** Devices granted earlier (`[]` when the browser lacks `getDevices`). */
export async function grantedXrpDevices(): Promise<BluetoothDeviceLike[]> {
  const bt = bluetooth();
  if (!bt?.getDevices) return [];
  try {
    return (await bt.getDevices()).filter((d) => d.name?.startsWith("XRP-"));
  } catch {
    return [];
  }
}
