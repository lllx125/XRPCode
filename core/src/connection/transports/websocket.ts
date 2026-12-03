/**
 * Wi-Fi console: a WebSocket to the robot service's `/xrp/console`
 * (see `specs/connection.md` → "transports/websocket.ts" and
 * "Robot Wi-Fi service protocol").
 *
 * Uses the standard `WebSocket` class (browsers and Node ≥ 22), so the
 * robot-hosted page and the local app share this file.
 */

import { BaseTransport } from "../transport";
import type { CloseReason } from "../types";
import { RobotBusyError, TransportClosedError } from "../types";
import { clearTimer, getWebSocketCtor, setTimer, type WebSocketLike } from "../platform";

/** Robot close codes (see the service protocol). */
const CLOSE_BUSY = 4001;
const CLOSE_TAKEN_OVER = 4002;
const CLOSE_BLUETOOTH_CONSOLE = 4003;
const CLOSE_NORMAL = 1000;

/** Text frame that asks the robot service to interrupt the running program. */
const INTERRUPT_FRAME = "I";

/** Maps a WebSocket close code to a `CloseReason`. */
export function closeReasonFromCode(code: number, reason = ""): CloseReason {
  switch (code) {
    case CLOSE_BUSY:
      return { code: "busy", message: "The robot is controlled by another device" };
    case CLOSE_TAKEN_OVER:
      return { code: "taken_over", message: "Another device took over the robot" };
    case CLOSE_BLUETOOTH_CONSOLE:
      return { code: "error", message: "The robot's console is on Bluetooth (bluetooth_when_wifi)" };
    case CLOSE_NORMAL:
      return { code: "user", message: "Closed" };
    default:
      return { code: "device_lost", message: reason || `Wi-Fi connection lost (code ${code})` };
  }
}

export class WebSocketTransport extends BaseTransport {
  readonly kind = "wifi" as const;
  readonly maxWriteChunk = 1024;
  readonly interruptStopsProgram = true;
  /** Robot IP or hostname (the robot page passes `location.host`). */
  readonly host: string;

  private readonly clientId: string;
  private readonly takeover: boolean;
  /**
   * How long `open()` waits after the socket opened for a `4001 busy` close.
   * The robot accepts a refused socket first and closes it right away.
   */
  private readonly busyWindowMs: number;
  private ws: WebSocketLike | null = null;

  constructor(opts: { host: string; clientId: string; takeover?: boolean; busyWindowMs?: number }) {
    super();
    this.host = opts.host;
    this.clientId = opts.clientId;
    this.takeover = opts.takeover ?? false;
    this.busyWindowMs = opts.busyWindowMs ?? 1000;
  }

  /** The console URL for this host and client. */
  get url(): string {
    return (
      "ws://" +
      this.host +
      "/xrp/console?client=" +
      encodeURIComponent(this.clientId) +
      "&takeover=" +
      (this.takeover ? 1 : 0)
    );
  }

  /**
   * Opens the socket. Resolves once it is open and the robot did not refuse
   * it within `busyWindowMs`; a `4001` close in that window rejects with
   * `RobotBusyError`, any other early close with `TransportClosedError`.
   */
  protected openImpl(): Promise<void> {
    const Ctor = getWebSocketCtor();
    const ws = new Ctor(this.url);
    ws.binaryType = "arraybuffer";
    this.ws = ws;

    return new Promise<void>((resolve, reject) => {
      let settled = false;
      let windowTimer: unknown = null;

      const settle = (err: Error | null) => {
        if (settled) return;
        settled = true;
        clearTimer(windowTimer);
        if (err) {
          this.ws = null;
          reject(err);
        } else {
          resolve();
        }
      };

      ws.onopen = () => {
        // The robot accepts a refused client, then closes with 4001 at once:
        // wait a moment before reporting success.
        windowTimer = setTimer(() => settle(null), this.busyWindowMs);
      };

      ws.onmessage = (ev) => {
        const data = ev.data;
        // Binary frames are console bytes; text frames are not used robot → client.
        if (data instanceof ArrayBuffer) this.emitData(new Uint8Array(data));
        else if (ArrayBuffer.isView(data)) {
          this.emitData(new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)));
        }
      };

      ws.onerror = () => {
        // A close event always follows an error; it decides the reason.
      };

      ws.onclose = (ev) => {
        if (this.ws === ws) this.ws = null;
        const reason = closeReasonFromCode(ev.code, ev.reason);
        if (!settled) {
          settle(ev.code === CLOSE_BUSY ? new RobotBusyError(reason.message) : new TransportClosedError(reason));
          return;
        }
        this.handleClose(reason);
      };
    });
  }

  protected async closeImpl(): Promise<void> {
    const ws = this.ws;
    this.ws = null;
    ws?.close(CLOSE_NORMAL);
  }

  /** Sends one binary frame (at most `maxWriteChunk` bytes). */
  protected async writeChunk(piece: Uint8Array): Promise<void> {
    if (!this.ws) throw this.closedError();
    // Copy: `piece` may be a view on a larger buffer that the caller reuses.
    this.ws.send(piece.slice());
  }

  /** Sends the interrupt text frame `"I"` (never a `0x03` byte, see the Stop rule). */
  async interrupt(): Promise<void> {
    if (!this.isOpen || !this.ws) throw this.closedError();
    this.ws.send(INTERRUPT_FRAME);
  }

  /**
   * Closes with `device_lost`. Called by status polling after 2 failed probes,
   * since a silent network drop is not reported by the WebSocket API.
   */
  markLost(): void {
    const ws = this.ws;
    this.ws = null;
    this.handleClose({ code: "device_lost", message: "The robot stopped answering over Wi-Fi" });
    try {
      ws?.close(CLOSE_NORMAL);
    } catch {
      // Already closed.
    }
  }
}
