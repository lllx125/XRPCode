/**
 * USB transport of the local app: the robot's MicroPython REPL over a USB CDC
 * serial port, through the `serialport` package
 * (see `specs/connection.md` → "app/src/connection/transports/serial.ts").
 */

import { SerialPort } from "serialport";
import { BaseTransport, RobotError, XRP_USB_IDS } from "@xrpcode/core";

/** One XRP serial port found by `listXrpPorts`. */
export interface UsbPortInfo {
  path: string;
  /** Lowercased USB serial number, or `null` when the OS does not report one. */
  serialNumber: string | null;
}

/** Message shown when another program already holds the port. */
const PORT_BUSY_MESSAGE = "Port in use by another program (another IDE window or mpremote?)";

/**
 * Open errors that mean "another program holds the port":
 *  - Windows: "Access denied"
 *  - macOS/Linux: the advisory lock failed ("Cannot lock port"), or EBUSY.
 */
function isPortBusyError(message: string): boolean {
  return /access denied|cannot lock port|resource busy|ebusy/i.test(message);
}

/** `"\r\x03"`: Ctrl-C after a carriage return, which interrupts a running program. */
const INTERRUPT_BYTES = new Uint8Array([0x0d, 0x03]);

export class SerialTransport extends BaseTransport {
  readonly kind = "usb" as const;
  readonly maxWriteChunk = 256;
  readonly interruptStopsProgram = true;

  /** The OS path of the port (e.g. `COM5`, `/dev/ttyACM0`). */
  readonly path: string;

  /** The open port; `null` while closed. A new `SerialPort` is created on every `open()`. */
  private port: SerialPort | null = null;

  constructor(path: string) {
    super();
    this.path = path;
  }

  protected async openImpl(): Promise<void> {
    const port = new SerialPort({ path: this.path, baudRate: 115200, autoOpen: false });
    await new Promise<void>((resolve, reject) => {
      port.open((err) => {
        if (!err) return resolve();
        const message = err.message ?? String(err);
        if (isPortBusyError(message)) reject(new RobotError("port_busy", PORT_BUSY_MESSAGE));
        else reject(new RobotError("port_open_failed", message));
      });
    });
    this.port = port;

    // Data from the robot: copy each Buffer into a plain Uint8Array.
    port.on("data", (chunk: Buffer) => this.emitData(new Uint8Array(chunk)));
    // An unplugged robot shows up as `close` (with a disconnect error) or `error`.
    // `handleClose` ignores these after our own `close()` (it already fired `user`).
    const lost = () => this.handleClose({ code: "device_lost", message: "The USB connection was lost" });
    port.on("close", lost);
    port.on("error", lost);
  }

  protected async closeImpl(): Promise<void> {
    const port = this.port;
    this.port = null;
    if (!port) return;
    port.removeAllListeners("data");
    port.removeAllListeners("close");
    // Keep a no-op error listener so a late error event cannot crash the process.
    port.removeAllListeners("error");
    port.on("error", () => undefined);
    if (!port.isOpen) return;
    await new Promise<void>((resolve) => port.close(() => resolve()));
  }

  protected async writeChunk(piece: Uint8Array): Promise<void> {
    const port = this.port;
    if (!port) throw this.closedError();
    await new Promise<void>((resolve, reject) => {
      port.write(Buffer.from(piece), (err) => {
        if (err) return reject(err);
        // `drain` resolves once the bytes were handed to the OS.
        port.drain((drainErr) => (drainErr ? reject(drainErr) : resolve()));
      });
    });
  }

  /** USB stop: Ctrl-C into the console stream (see the Stop rule). */
  async interrupt(): Promise<void> {
    await this.write(INTERRUPT_BYTES);
  }
}

/**
 * Lists the serial ports that belong to an XRP (matched by USB vendor and
 * product id). `serialNumber` is lowercased. On MicroPython rp2 builds it is
 * the robot id; Discovery treats anything that is not 16 hex characters as
 * unidentified.
 */
export async function listXrpPorts(): Promise<UsbPortInfo[]> {
  const ports = await SerialPort.list();
  const result: UsbPortInfo[] = [];
  for (const p of ports) {
    // `serialport` reports the ids as hex strings without `0x` (e.g. "1b4f").
    const vendorId = p.vendorId ? parseInt(p.vendorId, 16) : NaN;
    const productId = p.productId ? parseInt(p.productId, 16) : NaN;
    if (!XRP_USB_IDS.some((id) => id.vendorId === vendorId && id.productId === productId)) continue;
    result.push({ path: p.path, serialNumber: p.serialNumber ? p.serialNumber.toLowerCase() : null });
  }
  return result;
}
