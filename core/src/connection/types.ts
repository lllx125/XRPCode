/**
 * Shared types, constants and error classes of the Connection module
 * (see `specs/connection.md` → "core/src/connection/types.ts").
 *
 * This file is pure TypeScript: it is used unchanged by the website, the
 * robot-hosted page and the local app.
 */

/** The three ways a client can reach a robot. */
export type TransportKind = "usb" | "wifi" | "bluetooth";

/** Transport priority, best first. Used for `RobotSummary.best` and automatic upgrades. */
export const TRANSPORT_PRIORITY: TransportKind[] = ["usb", "wifi", "bluetooth"];

/** Base URL of the local app's HTTP server (served by the App shell). */
export const APP_BASE_URL = "http://127.0.0.1:27823";

/** USB vendor/product ids of XRP controllers. */
export const XRP_USB_IDS: { vendorId: number; productId: number }[] = [
  // SparkFun XRP Controller (RP2350).
  { vendorId: 0x1b4f, productId: 0x0046 },
  // MicroPython on a Pico W (beta XRP).
  { vendorId: 0x2e8a, productId: 0x0005 },
];

/**
 * Nordic UART Service used by the official robot Bluetooth REPL.
 * `rx` = client → robot (write), `tx` = robot → client (indicate).
 */
export const NUS = {
  service: "6e400001-b5a3-f393-e0a9-e50e24dcca9e",
  rx: "6e400002-b5a3-f393-e0a9-e50e24dcca9e",
  tx: "6e400003-b5a3-f393-e0a9-e50e24dcca9e",
} as const;

/**
 * The official binary XPP characteristics inside the NUS service.
 * `rx` = client → robot (write), `tx` = robot → client (notify).
 */
export const XPP = {
  rx: "92ae6088-f24d-4360-b1b1-a432a8ed36ff",
  tx: "92ae6088-f24d-4360-b1b1-a432a8ed36fe",
} as const;

/**
 * Robot files owned by the official library update and by XRP local.
 * Coding Panel treats them as read-only, Robot setup installs them and Agent
 * is told not to edit them.
 */
export const SYSTEM_PATHS: string[] = [
  "/lib/XRPLib",
  "/lib/ble",
  "/lib/phew",
  "/lib/AgXRPLib",
  "/lib/xrpcode",
  "/boot.py",
  "/main.py",
];

/**
 * True when `path` equals an entry of `SYSTEM_PATHS` or lies below one of
 * them (`/lib/XRPLib/motor.py`). `/lib/XRPLibrary` is not below `/lib/XRPLib`.
 */
export function isSystemPath(path: string): boolean {
  return SYSTEM_PATHS.some((entry) => path === entry || path.startsWith(entry + "/"));
}

/** Why a transport or session closed. */
export type CloseCode = "user" | "device_lost" | "busy" | "taken_over" | "reset" | "error";

export interface CloseReason {
  code: CloseCode;
  message: string;
}

/** What a robot reports about itself (parsed from `SNIPPET_INFO`). */
export interface RobotInfo {
  /** `machine.unique_id()` as lowercase hex (16 characters). */
  id: string;
  /** Last 5 hex characters of `id`. */
  shortId: string;
  /** Configured name, or the default `xrp-<short id>`. */
  name: string;
  model: string;
  firmware: string;
  /** XRPLib version, `null` when the library is missing. */
  xrplib: string | null;
  /** Robot service (XRP local) version, `null` when not installed. */
  service: string | null;
  wifi: { configured: boolean; ssid: string | null; connected: boolean; ip: string | null };
}

/** `GET /xrp/status` of the robot Wi-Fi service, in camelCase. */
export interface RobotStatus {
  id: string;
  shortId: string;
  name: string;
  model: string;
  firmware: string;
  xrplib: string | null;
  service: string | null;
  wifi: { ssid: string | null; ip: string | null; rssi: number | null };
  /** Lease holder on any transport (#131), `null` when nobody holds the lease. */
  controller: { clientId: string; sinceMs: number; transport: TransportKind } | null;
  /** `null` while the console is on Bluetooth. */
  running: boolean | null;
  uptimeMs: number;
}

export interface DirEntry {
  name: string;
  type: "file" | "dir";
  size: number;
}

/** Output of one raw-REPL execution. A non-empty `stderr` means the code raised. */
export interface ExecResult {
  stdout: string;
  stderr: string;
}

/**
 * Controller lease state of a session (#131): `pending` = not claimed yet
 * (USB/Bluetooth before the first command), `controller` = may control the
 * robot, `read_only` = another client controls it.
 */
export type ControlState = "pending" | "controller" | "read_only";

export interface ControlInfo {
  state: ControlState;
  /** The lease holder's transport when known (`read_only` only). */
  holder: TransportKind | null;
  /**
   * `busy`: another client holds the lease (the REPL is idle); `taken_over`:
   * another client took over this session; `running`: a program runs and
   * this session cannot tell who started it.
   */
  reason: "busy" | "taken_over" | "running" | null;
}

export type ConnectionState = "connecting" | "connected" | "switching" | "disconnected";

/** One robot as listed by the Connection Panel (website and app). */
export interface RobotSummary {
  /** `null` for a USB port / Bluetooth device whose robot is not identified yet. */
  id: string | null;
  shortId: string | null;
  name: string | null;
  model: string | null;
  /** `detail` is the port name, Bluetooth device name, or IP. */
  transports: Partial<Record<TransportKind, { available: boolean; detail: string }>>;
  best: TransportKind | null;
  connection: { transport: TransportKind; pinned: boolean; state: ConnectionState } | null;
  running: boolean | null;
  /** The connected session's controller lease state, `null` when not connected (#131). */
  control: ControlInfo | null;
  /** True when the last USB probe could not open the port (held by another tab or program). */
  portBusy?: boolean;
  /** True while a USB port is queued or being probed to identify its robot. */
  checking?: boolean;
  lastSeen: number | null;
  /** Transport used when the robot was last connected (#117). */
  lastTransport?: TransportKind | null;
}

/**
 * Stable list key of a summary: the robot id, or `"usb:<port>"` /
 * `"ble:<device name>"` while the robot is not identified.
 */
export function summaryKey(s: RobotSummary): string {
  if (s.id) return s.id;
  if (s.transports.usb) return "usb:" + s.transports.usb.detail;
  if (s.transports.bluetooth) return "ble:" + s.transports.bluetooth.detail;
  // An unidentified robot always has a USB or Bluetooth entry; this is a last resort.
  if (s.transports.wifi) return "wifi:" + s.transports.wifi.detail;
  return "unknown";
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/**
 * Base class of every Connection error. `code` is a short machine-readable
 * string (e.g. `"busy"`, `"not_found"`); it survives the app's HTTP API.
 * Named `RobotError` so it never shadows a platform error class.
 */
export class RobotError extends Error {
  readonly code: string;

  constructor(code: string, message?: string) {
    super(message ?? code);
    this.code = code;
    this.name = "RobotError";
  }
}

/** A program is running, or another client holds the controller lease (#131). */
export class RobotBusyError extends RobotError {
  constructor(message = "The robot is busy") {
    super("busy", message);
    this.name = "RobotBusyError";
  }
}

/** The transport is closed; `reason` says why. */
export class TransportClosedError extends RobotError {
  readonly reason: CloseReason;

  constructor(reason: CloseReason = { code: "error", message: "The connection is closed" }) {
    super("closed", reason.message);
    this.reason = reason;
    this.name = "TransportClosedError";
  }
}

/** Unexpected bytes from the raw REPL. */
export class ReplProtocolError extends RobotError {
  constructor(message = "Unexpected reply from the robot's REPL") {
    super("protocol", message);
    this.name = "ReplProtocolError";
  }
}

export class RobotTimeoutError extends RobotError {
  constructor(message = "The robot did not answer in time") {
    super("timeout", message);
    this.name = "RobotTimeoutError";
  }
}

/** A transport reached a different robot than expected. */
export class RobotMismatchError extends RobotError {
  constructor(message = "Connected to a different robot than expected") {
    super("mismatch", message);
    this.name = "RobotMismatchError";
  }
}

/** JSON form of a `RobotError`, used in the app's HTTP API bodies. */
export interface RobotErrorJson {
  code: string;
  message: string;
}

/** Rebuilds the matching `RobotError` subclass; unknown codes give a plain `RobotError`. */
export function robotErrorFromJson(json: { code: string; message?: string }): RobotError {
  const message = json.message ?? json.code;
  switch (json.code) {
    case "busy":
      return new RobotBusyError(message);
    case "closed":
      return new TransportClosedError({ code: "error", message });
    case "protocol":
      return new ReplProtocolError(message);
    case "timeout":
      return new RobotTimeoutError(message);
    case "mismatch":
      return new RobotMismatchError(message);
    default:
      return new RobotError(json.code, message);
  }
}

/** JSON body for an error; errors that are not `RobotError`s become code `"internal"`. */
export function robotErrorToJson(e: unknown): RobotErrorJson {
  if (e instanceof RobotError) return { code: e.code, message: e.message };
  return { code: "internal", message: e instanceof Error ? e.message : String(e) };
}
