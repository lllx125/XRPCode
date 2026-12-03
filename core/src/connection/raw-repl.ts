/**
 * The standard MicroPython raw REPL (same protocol as `mpremote`) over any
 * `Transport` (see `specs/connection.md` → "raw-repl.ts").
 *
 * Byte routing: while a command is active (from `enter()` until `exit()`
 * finishes) every received byte goes to an internal buffer read by
 * `readUntil`; otherwise bytes go to `onConsole` listeners (friendly REPL
 * output, typed echo, program output printed outside a command).
 *
 * Raw REPL exchange, as measured on an XRP (MicroPython 1.25):
 *   enter:  "\r\x03\x03" → "\r\n>>> ..." (discarded), "\x01" → "\r\nraw REPL; CTRL-B to exit\r\n>"
 *   exec:   code + "\x04" → "OK" <stdout> "\x04" <stderr> "\x04" ">"
 *   exit:   "\x02" → "\r\nMicroPython v… on …\r\nType "help()" for more information.\r\n>>> "
 */

import type { Transport } from "./transport";
import { Listeners } from "./transport";
import type { CloseReason, ExecResult } from "./types";
import { ReplProtocolError, RobotTimeoutError, TransportClosedError } from "./types";
import { clearTimer, concatBytes, indexOfBytes, setTimer, sleep, utf8Decode, utf8Encode } from "./platform";

const RAW_BANNER = utf8Encode("raw REPL; CTRL-B to exit\r\n>");
const FRIENDLY_PROMPT = utf8Encode(">>> ");
const EOT = Uint8Array.of(0x04);
const PROMPT = utf8Encode(">");
const OK = utf8Encode("OK");
const EMPTY = new Uint8Array(0);

/** How long `enter()` waits for the banner per attempt (ms). */
export const ENTER_TIMEOUT_MS = 2000;
/** Retries of `enter()` after the first attempt (see the Stop rule). */
export const ENTER_RETRIES = 3;
/** How long `exec()` waits for `OK` (ms). */
export const OK_TIMEOUT_MS = 2000;
/** How long `exit()` waits to swallow the friendly banner (ms). */
export const EXIT_BANNER_TIMEOUT_MS = 1000;

/**
 * Optional stream filter applied to console bytes and to the stdout of
 * `execFollow` (the session plugs in an `XppFilter` adapter so XPP frames,
 * which may contain `0x04`, are removed before the end of stdout is searched).
 */
export interface ByteFilter {
  /** Returns the bytes to pass on; may hold some back. Empty input releases stale held bytes. */
  push(data: Uint8Array): Uint8Array;
  /** Releases every held byte. */
  flush(): Uint8Array;
  /** True while bytes are held back. */
  readonly holding: boolean;
}

/** How long to wait before re-checking a filter that holds bytes (ms). */
const FILTER_RECHECK_MS = 220;

export class RawRepl {
  private readonly transport: Transport;
  private readonly filter: ByteFilter | null;
  private readonly consoleListeners = new Listeners<Uint8Array>();
  /** Bytes received during a command, not yet consumed. */
  private buf: Uint8Array = EMPTY;
  /** True from the start of `enter()` until `exit()` finished (bytes go to `buf`). */
  private capturing = false;
  /** True while the robot is believed to be in raw mode. */
  private raw = false;
  /** Wakes the current reader on new data, close or abort. */
  private wake: (() => void) | null = null;
  /** Set when the transport closed or `abort()` was called; readers throw it. */
  private failure: Error | null = null;
  /** Timer that re-pushes an empty chunk through `filter` (console path). */
  private consoleRecheck: unknown = null;

  constructor(transport: Transport, opts: { filter?: ByteFilter } = {}) {
    this.transport = transport;
    this.filter = opts.filter ?? null;
    transport.onData((data) => this.handleData(data));
    transport.onClose((reason) => this.handleClose(reason));
  }

  /** True between a successful `enter()` and `exit()`. */
  get inRawMode(): boolean {
    return this.raw;
  }

  /** Bytes received outside `enter()`…`exit()`, after the filter. */
  onConsole(cb: (data: Uint8Array) => void): () => void {
    return this.consoleListeners.add(cb);
  }

  // -------------------------------------------------------------------------
  // Byte routing
  // -------------------------------------------------------------------------

  private handleData(data: Uint8Array): void {
    if (this.capturing) {
      this.buf = this.buf.length ? concatBytes(this.buf, data) : data.slice();
      this.notify();
    } else {
      this.emitConsole(data);
    }
  }

  /** Passes console bytes through the filter to the listeners. */
  private emitConsole(data: Uint8Array): void {
    const out = this.filter ? this.filter.push(data) : data;
    if (out.length) this.consoleListeners.emit(out);
    this.scheduleConsoleRecheck();
  }

  /** Releases held console bytes once they are stale (see `XppFilter`). */
  private scheduleConsoleRecheck(): void {
    clearTimer(this.consoleRecheck);
    this.consoleRecheck = null;
    if (!this.filter?.holding) return;
    this.consoleRecheck = setTimer(() => {
      this.consoleRecheck = null;
      if (!this.capturing) this.emitConsole(EMPTY);
    }, FILTER_RECHECK_MS);
  }

  private handleClose(reason: CloseReason): void {
    this.raw = false;
    this.failure = new TransportClosedError(reason);
    this.notify();
  }

  private notify(): void {
    const wake = this.wake;
    this.wake = null;
    wake?.();
  }

  /**
   * Makes pending and future reads of the current command fail with `error`
   * (e.g. when the robot was reset on purpose). Cleared by the next `enter()`.
   */
  abort(error: Error): void {
    this.failure = error;
    this.raw = false;
    this.notify();
  }

  /** Waits for new data, a close/abort, or `deadline` (ms timestamp). */
  private waitForData(deadline: number): Promise<"data" | "timeout"> {
    return new Promise((resolve) => {
      const remaining = deadline - Date.now();
      if (remaining <= 0) return resolve("timeout");
      // No timer for an infinite deadline (timers overflow above 2^31 - 1 ms).
      const timer =
        remaining === Infinity
          ? null
          : setTimer(() => {
              if (this.wake === wakeFn) this.wake = null;
              resolve("timeout");
            }, Math.min(remaining, 0x7fffffff));
      const wakeFn = () => {
        clearTimer(timer);
        resolve("data");
      };
      this.wake = wakeFn;
    });
  }

  /**
   * Returns the buffered bytes before `marker` and consumes the marker.
   * Throws `RobotTimeoutError` after `timeoutMs`, or the close/abort error.
   */
  async readUntil(marker: Uint8Array, timeoutMs: number): Promise<Uint8Array> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const idx = indexOfBytes(this.buf, marker);
      if (idx >= 0) {
        const before = this.buf.slice(0, idx);
        this.buf = this.buf.slice(idx + marker.length);
        return before;
      }
      if (this.failure) throw this.failure;
      if ((await this.waitForData(deadline)) === "timeout") {
        throw new RobotTimeoutError("Timed out waiting for the robot's REPL");
      }
    }
  }

  // -------------------------------------------------------------------------
  // Commands
  // -------------------------------------------------------------------------

  private async send(text: string | Uint8Array): Promise<void> {
    await this.transport.write(typeof text === "string" ? utf8Encode(text) : text);
  }

  /**
   * Enters the raw REPL: `\r\x03\x03`, 100 ms, discard, `\x01`, wait for the
   * banner (2 s). Retries up to 3 times with a fresh `\r\x03\x03\x01` 100 ms
   * apart, because XPP polling of a stopping program may eat the first bytes.
   * Throws `ReplProtocolError` if the banner never appears.
   */
  async enter(): Promise<void> {
    // Hand console bytes still held by the filter to the console first.
    if (this.filter && !this.capturing) {
      const held = this.filter.flush();
      if (held.length) this.consoleListeners.emit(held);
    }
    this.capturing = true;
    this.failure = null;
    this.buf = EMPTY;
    try {
      await this.send("\r\x03\x03");
      await sleep(100);
      this.throwIfFailed();
      this.buf = EMPTY;
      await this.send("\x01");
      for (let attempt = 0; ; attempt++) {
        try {
          await this.readUntil(RAW_BANNER, ENTER_TIMEOUT_MS);
          this.raw = true;
          return;
        } catch (e) {
          if (!(e instanceof RobotTimeoutError) || attempt >= ENTER_RETRIES) {
            if (e instanceof RobotTimeoutError) {
              throw new ReplProtocolError("The robot did not enter the raw REPL");
            }
            throw e;
          }
        }
        await sleep(100);
        this.throwIfFailed();
        this.buf = EMPTY;
        await this.send("\r\x03\x03\x01");
      }
    } catch (e) {
      this.capturing = false;
      this.buf = EMPTY;
      throw e;
    }
  }

  private throwIfFailed(): void {
    if (this.failure) throw this.failure;
  }

  /** Writes the code and `\x04`, then expects `OK` within 2 s. */
  private async startExec(code: string): Promise<void> {
    if (!this.raw) throw new ReplProtocolError("Not in raw REPL mode");
    this.buf = EMPTY;
    await this.send(concatBytes(utf8Encode(code), EOT));
    const deadline = Date.now() + OK_TIMEOUT_MS;
    while (this.buf.length < OK.length) {
      this.throwIfFailed();
      if ((await this.waitForData(deadline)) === "timeout") {
        throw new RobotTimeoutError("The robot did not acknowledge the code");
      }
    }
    if (this.buf[0] !== OK[0] || this.buf[1] !== OK[1]) {
      throw new ReplProtocolError("Expected OK from the raw REPL, got " + JSON.stringify(utf8Decode(this.buf)));
    }
    this.buf = this.buf.slice(OK.length);
  }

  /**
   * Runs `code` in raw mode and returns its output. Each of stdout, stderr and
   * the final prompt must arrive within `timeoutMs`.
   */
  async exec(code: string, timeoutMs = 10000): Promise<ExecResult> {
    await this.startExec(code);
    const stdout = await this.readUntil(EOT, timeoutMs);
    const stderr = await this.readUntil(EOT, timeoutMs);
    await this.readUntil(PROMPT, timeoutMs);
    return { stdout: utf8Decode(stdout), stderr: utf8Decode(stderr) };
  }

  /**
   * Like `exec`, but streams stdout bytes to `onOutput` as they arrive (used
   * for running programs). If a `filter` was given to the constructor, stdout
   * passes through it first, so filtered-out data (XPP frames) can neither
   * reach `onOutput` nor end stdout early. `ExecResult.stdout` holds the
   * complete filtered stdout.
   */
  async execFollow(
    code: string,
    onOutput: (data: Uint8Array) => void,
    timeoutMs = Infinity,
  ): Promise<ExecResult> {
    await this.startExec(code);
    const collected: Uint8Array[] = [];
    const emit = (bytes: Uint8Array) => {
      if (bytes.length === 0) return;
      collected.push(bytes);
      onOutput(bytes);
    };

    // Stdout phase: move bytes from `buf` through the filter until EOT.
    let deadline = Date.now() + timeoutMs;
    let pending: Uint8Array = this.filter ? this.filter.push(this.takeBuf()) : this.takeBuf();
    for (;;) {
      const end = pending.indexOf(0x04);
      if (end >= 0) {
        emit(pending.slice(0, end));
        // Everything after EOT (plus whatever the filter still holds) is stderr.
        const rest = concatBytes(pending.slice(end + 1), this.filter ? this.filter.flush() : EMPTY);
        this.buf = concatBytes(rest, this.buf);
        break;
      }
      emit(pending);
      this.throwIfFailed();
      // Re-check a filter that holds bytes even if no new data arrives.
      const waitUntil = this.filter?.holding ? Math.min(deadline, Date.now() + FILTER_RECHECK_MS) : deadline;
      const woke = await this.waitForData(waitUntil);
      if (woke === "timeout" && Date.now() >= deadline) {
        throw new RobotTimeoutError("Timed out waiting for program output");
      }
      if (woke === "data") deadline = Date.now() + timeoutMs;
      const chunk = this.takeBuf();
      pending = this.filter ? this.filter.push(chunk) : chunk;
    }
    const stderr = await this.readUntil(EOT, timeoutMs);
    await this.readUntil(PROMPT, timeoutMs);
    return { stdout: utf8Decode(concatBytes(...collected)), stderr: utf8Decode(stderr) };
  }

  /** Takes and clears the command buffer. */
  private takeBuf(): Uint8Array {
    const b = this.buf;
    this.buf = EMPTY;
    return b;
  }

  /**
   * Leaves raw mode with `\x02` and swallows the friendly banner (up to
   * `>>> `, at most 1 s) so it does not appear in the console after every
   * command. Afterwards received bytes go to `onConsole` again.
   */
  async exit(): Promise<void> {
    try {
      if (this.raw && this.transport.isOpen) {
        this.buf = EMPTY;
        await this.send("\x02");
        this.raw = false;
        try {
          await this.readUntil(FRIENDLY_PROMPT, EXIT_BANNER_TIMEOUT_MS);
        } catch {
          // A missing banner is harmless: the robot is in the friendly REPL either way.
        }
      }
    } finally {
      this.raw = false;
      this.capturing = false;
      this.buf = EMPTY;
    }
  }
}
