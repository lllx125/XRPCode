/**
 * USB console through Web Serial (see `specs/connection.md` -> "webserial.ts").
 */
import { BaseTransport, RobotError, XRP_USB_IDS } from "@xrpcode/core";

/** The subset of the Web Serial API used here (TypeScript's DOM lib has no types for it). */
export interface SerialPortLike {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  getInfo(): { usbVendorId?: number; usbProductId?: number };
}

interface SerialLike {
  requestPort(opts: { filters: { usbVendorId: number; usbProductId: number }[] }): Promise<SerialPortLike>;
  getPorts(): Promise<SerialPortLike[]>;
  addEventListener(type: string, cb: (ev: { target?: unknown; port?: unknown }) => void): void;
  removeEventListener(type: string, cb: (ev: { target?: unknown; port?: unknown }) => void): void;
}

function serial(): SerialLike {
  const s = (navigator as Navigator & { serial?: SerialLike }).serial;
  if (!s) throw new RobotError("unsupported", "Web Serial is not available in this browser");
  return s;
}

const PORT_BUSY_MESSAGE =
  "This USB port is in use by another tab or program. Close it, or unplug and replug the robot, then try again.";

function isPortBusyError(e: unknown): boolean {
  const name = (e as { name?: string })?.name;
  const message = e instanceof Error ? e.message : String(e);
  return name === "NetworkError" || /failed to open serial port|already open|access denied|resource busy/i.test(message);
}

export class WebSerialTransport extends BaseTransport {
  readonly kind = "usb" as const;
  readonly maxWriteChunk = 256;
  readonly interruptStopsProgram = true;

  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private onDisconnect: ((ev: { target?: unknown; port?: unknown }) => void) | null = null;

  constructor(readonly port: SerialPortLike) {
    super();
  }

  protected async openImpl(): Promise<void> {
    // The baud rate is ignored by USB CDC but required by the API.
    try {
      await this.port.open({ baudRate: 115200 });
    } catch (e) {
      if (e instanceof RobotError) throw e;
      if (isPortBusyError(e)) throw new RobotError("port_busy", PORT_BUSY_MESSAGE);
      throw new RobotError("port_open_failed", e instanceof Error ? e.message : String(e));
    }
    if (!this.port.readable || !this.port.writable) {
      await this.port.close().catch(() => undefined);
      throw new RobotError("error", "The serial port is not readable and writable");
    }
    this.reader = this.port.readable.getReader();
    this.writer = this.port.writable.getWriter();
    void this.readLoop(this.reader);

    // Unplugging the cable: the browser fires `disconnect` on navigator.serial.
    this.onDisconnect = (ev) => {
      if ((ev.target ?? ev.port) === this.port) {
        this.handleClose({ code: "device_lost", message: "The USB cable was unplugged" });
        void this.releasePort();
      }
    };
    serial().addEventListener("disconnect", this.onDisconnect);
  }

  /** Forwards every chunk to `onData` until the reader is cancelled or the port fails. */
  private async readLoop(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value && value.length > 0) this.emitData(value);
      }
    } catch {
      // A read error means the device is gone (or we closed the port).
    }
    // If we did not close it ourselves, the link was lost.
    this.handleClose({ code: "device_lost", message: "The USB connection was lost" });
    void this.releasePort();
  }

  protected async closeImpl(): Promise<void> {
    await this.releasePort();
  }

  /** Cancels the reader, releases the locks and closes the port (safe to call twice). */
  private async releasePort(): Promise<void> {
    if (this.onDisconnect) {
      try {
        serial().removeEventListener("disconnect", this.onDisconnect);
      } catch {
        /* serial API vanished */
      }
      this.onDisconnect = null;
    }
    const reader = this.reader;
    const writer = this.writer;
    this.reader = null;
    this.writer = null;
    try {
      await reader?.cancel();
    } catch {
      /* already errored */
    }
    try {
      reader?.releaseLock();
      writer?.releaseLock();
    } catch {
      /* ignore */
    }
    if (reader || writer) await this.port.close().catch(() => undefined);
  }

  protected async writeChunk(piece: Uint8Array): Promise<void> {
    if (!this.writer) throw this.closedError();
    await this.writer.write(piece);
  }

  /** Ctrl-C: stops a running program (the session repeats it, see the Stop rule). */
  async interrupt(): Promise<void> {
    await this.write(new Uint8Array([0x0d, 0x03]));
  }
}

/** Opens the browser's port chooser, limited to XRP USB ids. */
export async function requestXrpPort(): Promise<SerialPortLike> {
  try {
    return await serial().requestPort({
      filters: XRP_USB_IDS.map((id) => ({ usbVendorId: id.vendorId, usbProductId: id.productId })),
    });
  } catch (e) {
    // The chooser rejects with NotFoundError when the user closes it.
    if (e instanceof RobotError) throw e;
    throw new RobotError("cancelled", "No USB device was selected");
  }
}

/** Ports the user granted earlier (no chooser), filtered to XRP USB ids. */
export async function grantedXrpPorts(): Promise<SerialPortLike[]> {
  const s = (navigator as Navigator & { serial?: SerialLike }).serial;
  if (!s) return [];
  const ports = await s.getPorts();
  return ports.filter((p) => {
    const info = p.getInfo();
    return XRP_USB_IDS.some((id) => id.vendorId === info.usbVendorId && id.productId === info.usbProductId);
  });
}
