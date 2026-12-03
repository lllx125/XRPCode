/**
 * The byte-stream abstraction every robot link implements
 * (see `specs/connection.md` → "transport.ts").
 */

import type { CloseReason, TransportKind } from "./types";
import { TransportClosedError } from "./types";

/**
 * A byte stream to the robot's MicroPython console (USB serial, Bluetooth
 * NUS, or the Wi-Fi WebSocket), plus the out-of-band XPP channel.
 */
export interface Transport {
  readonly kind: TransportKind;
  readonly isOpen: boolean;
  /** Largest single piece sent at once; `write` splits larger buffers. */
  readonly maxWriteChunk: number;
  /** `true` for USB and Wi-Fi: `interrupt()` stops running code. */
  readonly interruptStopsProgram: boolean;
  open(): Promise<void>;
  /** Idempotent; fires `onClose` with `{code: "user"}`. */
  close(): Promise<void>;
  /** Resolves when the bytes were handed to the OS/browser, in order; rejects with `TransportClosedError` when closed. */
  write(data: Uint8Array): Promise<void>;
  /** Console bytes from the robot, in order. Returns an unsubscribe function. */
  onData(cb: (data: Uint8Array) => void): () => void;
  onClose(cb: (reason: CloseReason) => void): () => void;
  /** USB: writes `"\r\x03"`; Wi-Fi: text frame `"I"`; Bluetooth: throws (use `stopByReset`). */
  interrupt(): Promise<void>;
  /**
   * Bluetooth only: sends the official stop message, waits for the `reset`
   * close, then reconnects. Resolves when the transport is open again.
   */
  stopByReset?(): Promise<void>;
  /** Sends one encoded XPP frame (USB/Wi-Fi: into the console stream; Bluetooth: `XPP.rx`). */
  writeXpp(frame: Uint8Array): Promise<void>;
  /** XPP bytes that arrive outside the console stream (Bluetooth `XPP.tx` only). */
  onXppData(cb: (data: Uint8Array) => void): () => void;
}

/** A tiny listener list: `add` returns the unsubscribe function. */
export class Listeners<T> {
  private readonly cbs = new Set<(value: T) => void>();

  add(cb: (value: T) => void): () => void {
    this.cbs.add(cb);
    return () => {
      this.cbs.delete(cb);
    };
  }

  /** Calls every listener; a throwing listener does not stop the others. */
  emit(value: T): void {
    for (const cb of [...this.cbs]) {
      try {
        cb(value);
      } catch {
        // Listener errors must not break the transport's data path.
      }
    }
  }

  get size(): number {
    return this.cbs.size;
  }
}

/**
 * Common transport plumbing: listener lists, `isOpen`, firing `onClose` once
 * per open period, and `write` split into `maxWriteChunk` pieces sent strictly
 * one at a time, in order, through a promise queue.
 *
 * Subclasses implement `openImpl`, `closeImpl`, `writeChunk` and `interrupt`,
 * and report data with `emitData` / `emitXppData` and unexpected closes with
 * `handleClose`.
 *
 * A transport may be opened again after it closed (Bluetooth `stopByReset`
 * reconnects the same object); listeners stay attached across re-opens.
 */
export abstract class BaseTransport implements Transport {
  abstract readonly kind: TransportKind;
  abstract readonly maxWriteChunk: number;
  abstract readonly interruptStopsProgram: boolean;

  private readonly dataListeners = new Listeners<Uint8Array>();
  private readonly xppListeners = new Listeners<Uint8Array>();
  private readonly closeListeners = new Listeners<CloseReason>();
  private openFlag = false;
  /** Reason of the last close, used for `TransportClosedError`s. */
  protected lastCloseReason: CloseReason | null = null;
  /** Tail of the write queue; never rejects (errors go to the caller of `write`). */
  private writeTail: Promise<void> = Promise.resolve();

  get isOpen(): boolean {
    return this.openFlag;
  }

  /** Opens the underlying link. No-op when already open. */
  async open(): Promise<void> {
    if (this.openFlag) return;
    await this.openImpl();
    this.openFlag = true;
    this.lastCloseReason = null;
  }

  /** Closes the link with code `user`. Idempotent: a closed transport does nothing. */
  async close(): Promise<void> {
    if (!this.openFlag) return;
    // Fire first, so close events raised by the underlying link while it
    // shuts down are ignored (the close was ours).
    this.handleClose({ code: "user", message: "Closed by the user" });
    await this.closeImpl();
  }

  /**
   * Marks the transport closed and fires `onClose` once. Subclasses call it
   * when the link drops; later calls until the next `open()` are ignored.
   */
  protected handleClose(reason: CloseReason): void {
    if (!this.openFlag) return;
    this.openFlag = false;
    this.lastCloseReason = reason;
    this.closeListeners.emit(reason);
  }

  /** Splits `data` into `maxWriteChunk` pieces and queues them behind earlier writes. */
  write(data: Uint8Array): Promise<void> {
    if (!this.openFlag) return Promise.reject(this.closedError());
    const pieces: Uint8Array[] = [];
    for (let i = 0; i < data.length; i += this.maxWriteChunk) {
      pieces.push(data.subarray(i, i + this.maxWriteChunk));
    }
    return this.enqueue(async () => {
      for (const piece of pieces) {
        if (!this.openFlag) throw this.closedError();
        await this.writeChunk(piece);
      }
    });
  }

  /**
   * Runs `task` after every earlier queued task has finished. Subclasses with
   * extra write paths (e.g. Bluetooth XPP) may keep their own queue instead.
   */
  protected enqueue(task: () => Promise<void>): Promise<void> {
    const result = this.writeTail.then(task);
    this.writeTail = result.catch(() => undefined);
    return result;
  }

  /** Default: XPP frames travel inside the console stream (USB and Wi-Fi). */
  writeXpp(frame: Uint8Array): Promise<void> {
    return this.write(frame);
  }

  onData(cb: (data: Uint8Array) => void): () => void {
    return this.dataListeners.add(cb);
  }

  onXppData(cb: (data: Uint8Array) => void): () => void {
    return this.xppListeners.add(cb);
  }

  onClose(cb: (reason: CloseReason) => void): () => void {
    return this.closeListeners.add(cb);
  }

  /** Delivers console bytes from the robot to `onData` listeners. */
  protected emitData(data: Uint8Array): void {
    this.dataListeners.emit(data);
  }

  /** Delivers out-of-band XPP bytes (Bluetooth `XPP.tx`) to `onXppData` listeners. */
  protected emitXppData(data: Uint8Array): void {
    this.xppListeners.emit(data);
  }

  /** The error thrown by writes on a closed transport. */
  protected closedError(): TransportClosedError {
    return new TransportClosedError(this.lastCloseReason ?? { code: "error", message: "The connection is not open" });
  }

  abstract interrupt(): Promise<void>;
  /** Opens the underlying link; must throw if it fails. */
  protected abstract openImpl(): Promise<void>;
  /** Releases the underlying link (called after `onClose` already fired). */
  protected abstract closeImpl(): Promise<void>;
  /** Sends one piece of at most `maxWriteChunk` bytes. Never called concurrently. */
  protected abstract writeChunk(piece: Uint8Array): Promise<void>;
}
