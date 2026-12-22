/**
 * `RobotSession`: the one transport-independent robot API used by every
 * other module, and `ReplRobotSession`, its raw-REPL implementation
 * (see `specs/connection.md` → "session.ts").
 */

import { LeaseNoticeFilter, XppFilter } from "./console-filter";
import { shortIdFromId, defaultName } from "./identity";
import { base64Decode, base64Encode, clearTimer, concatBytes, setTimer, sleep, utf8Decode, utf8Encode } from "./platform";
import { RawRepl, printable, type ByteFilter } from "./raw-repl";
import { postIdentify } from "./robot-http";
import {
  SNIPPET_IDENTIFY,
  SNIPPET_INFO,
  SNIPPET_LEASE_CLAIM,
  SNIPPET_LEASE_RELEASE,
  SNIPPET_PREPARE_RUN,
  SNIPPET_RESET_BOT,
  snippetListDir,
  snippetMkdir,
  snippetReadFileChunk,
  snippetRemove,
  snippetRename,
  snippetRun,
  snippetStat,
  snippetWriteFileChunk,
  parseLeaseClaim,
} from "./snippets";
import type { Transport } from "./transport";
import { Listeners } from "./transport";
import type { CloseReason, ControlInfo, DirEntry, ExecResult, RobotInfo, TransportKind } from "./types";
import {
  ReplProtocolError,
  RobotBusyError,
  RobotError,
  RobotMismatchError,
  RobotTimeoutError,
  TransportClosedError,
} from "./types";
import { encodeXpp, type XppMessage, type XppValue } from "./xpp";

/**
 * Robot primitives shared by `ReplRobotSession`, the app's `ManagedSession`
 * and the website's `AppRobotSession`. Features built from them (Wi-Fi setup,
 * rename, updates, …) are functions in their own modules taking a session.
 */
export interface RobotSession {
  readonly transportKind: TransportKind;
  readonly running: boolean;
  /** Cached after the first call; `refreshInfo()` re-reads. */
  info(): Promise<RobotInfo>;
  refreshInfo(): Promise<RobotInfo>;
  exec(code: string, timeoutMs?: number): Promise<ExecResult>;
  /**
   * Resolves when the program ends or is stopped. With `source`, that code runs instead of the
   * file at `path` and nothing is written to the robot (#186; `path` is then only a name).
   */
  run(path: string, onOutput: (data: Uint8Array) => void, source?: string): Promise<ExecResult>;
  stop(): Promise<void>;
  listDir(path: string): Promise<DirEntry[]>;
  /** `RobotError("not_found")` if missing. */
  readFile(path: string, onProgress?: (done: number, total: number) => void): Promise<Uint8Array>;
  writeFile(path: string, data: Uint8Array, onProgress?: (done: number, total: number) => void): Promise<void>;
  rename(src: string, dst: string): Promise<void>;
  remove(path: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  /** Keystrokes for the interactive console. */
  consoleWrite(data: Uint8Array): Promise<void>;
  /** Any number of listeners; all receive the same bytes. */
  onConsole(cb: (data: Uint8Array) => void): () => void;
  identify(): Promise<void>;
  onClose(cb: (reason: CloseReason) => void): () => void;
  close(): Promise<void>;
  /** PROGRAM_START seen and the program has not ended. */
  readonly xppActive: boolean;
  onXpp(cb: (msg: XppMessage) => void): () => void;
  onXppActive(cb: (active: boolean) => void): () => void;
  /** No-op while `!xppActive`; `var_update`s are merged to one per 50 ms. */
  sendXpp(msg: XppMessage): Promise<void>;
  /** Controller lease state (#131). */
  readonly control: ControlInfo;
  /** Fires on every change of `control`. */
  onControl(cb: (c: ControlInfo) => void): () => void;
  /** Claims the controller lease; **Take over** calls it with `true`. */
  claimControl(takeover?: boolean): Promise<ControlInfo>;
}

/** `readFile` chunk sizes (bytes) — 96 bytes give 128 base64 characters for Bluetooth. */
export const READ_CHUNK = { fast: 3072, bluetooth: 96 } as const;
/** `writeFile` chunk sizes (bytes). */
export const WRITE_CHUNK = { fast: 1536, bluetooth: 768 } as const;
/** Minimum time between two XPP `var_update` frames (ms). */
export const XPP_MIN_INTERVAL_MS = 50;
/** `stop()`: wait per interrupt attempt, attempts, and overall limit (ms). */
export const STOP_WAIT_MS = 300;
export const STOP_ATTEMPTS = 3;
export const STOP_TIMEOUT_MS = 3000;
/** `run()`'s stderr after a Bluetooth stop (the robot was reset). */
export const STOPPED_BY_RESET = "stopped (robot reset)";
/** `claimControl`: how long to wait for the REPL prompt in the idle check (ms). */
export const LEASE_IDLE_CHECK_MS = 500;
/** `run()`'s stderr when another device took over during the run (#131). */
export const TAKEN_OVER_STDERR = "taken over by another device";
/** Message of the `RobotBusyError` of a read-only session. */
export const READ_ONLY_MESSAGE = "Controlled by another device";

/** Turns a snippet traceback into a `RobotError` (`not_found` for ENOENT). */
function errorFromTraceback(stderr: string, path?: string): RobotError {
  const lines = stderr.trim().split(/\r?\n/);
  const last = printable(lines[lines.length - 1] ?? stderr);
  if (/ENOENT|\[Errno 2\]/.test(stderr)) {
    return new RobotError("not_found", path ? `No such file: ${path}` : last);
  }
  return new RobotError("robot_exception", last);
}

/** Raw snippet JSON of `SNIPPET_INFO` (two lines merged). */
interface InfoJson {
  id: string;
  name: string | null;
  model: string;
  fw: string;
  lib: string | null;
  svc: string | null;
  cfg: boolean;
  ssid: string | null;
  conn: boolean;
  ip: string | null;
}

/** Parses the output of `SNIPPET_INFO` into `RobotInfo`. Throws `ReplProtocolError` on bad output. */
export function parseInfoOutput(stdout: string): RobotInfo {
  let merged: Partial<InfoJson> = {};
  try {
    for (const line of stdout.split(/\r?\n/)) {
      if (line.trim()) merged = { ...merged, ...JSON.parse(line) };
    }
  } catch {
    throw new ReplProtocolError("Invalid robot info: " + stdout.slice(0, 200));
  }
  if (typeof merged.id !== "string") throw new ReplProtocolError("Robot info without id");
  const id = merged.id.toLowerCase();
  const shortId = shortIdFromId(id);
  return {
    id,
    shortId,
    name: merged.name || defaultName(shortId),
    model: merged.model ?? "",
    firmware: merged.fw ?? "",
    xrplib: merged.lib ?? null,
    service: merged.svc ?? null,
    wifi: {
      configured: Boolean(merged.cfg),
      ssid: merged.ssid ?? null,
      connected: Boolean(merged.conn),
      ip: merged.ip ?? null,
    },
  };
}

/** Parses `snippetListDir` output. */
function parseListDir(stdout: string): DirEntry[] {
  const entries: DirEntry[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    if (!line) continue;
    const [name, type, size] = line.split("\t");
    entries.push({ name, type: type === "d" ? "dir" : "file", size: Number(size) || 0 });
  }
  return entries;
}

/**
 * `RobotSession` over a raw REPL on any `Transport`.
 *
 * Commands (everything except `stop`, `consoleWrite`, `sendXpp`, `identify`
 * over Wi-Fi, the `on*` subscriptions and `close`) run one at a time in call
 * order; each does `enter()` → snippet(s) → `exit()`, so between commands the
 * robot sits in the friendly REPL and the interactive console works.
 */
export class ReplRobotSession implements RobotSession {
  private readonly transport: Transport;
  private readonly repl: RawRepl;
  private readonly expectedId: string | null;
  private readonly filter = new XppFilter();
  /** Strips lease notices before anything else sees the bytes (#131). */
  private readonly leaseFilter = new LeaseNoticeFilter();
  /** Bytes after the lease filter: what the `RawRepl` receives as transport data. */
  private readonly dataListeners = new Listeners<Uint8Array>();
  private leaseRecheck: unknown = null;
  private readonly clientId: string | null;
  private controlInfo: ControlInfo;
  private readonly controlListeners = new Listeners<ControlInfo>();
  /** Set when another device took over while `run()` was active. */
  private takenOverDuringRun = false;

  private readonly consoleListeners = new Listeners<Uint8Array>();
  private readonly closeListeners = new Listeners<CloseReason>();
  private readonly xppListeners = new Listeners<XppMessage>();
  private readonly xppActiveListeners = new Listeners<boolean>();

  /** Tail of the command queue (never rejects). */
  private queueTail: Promise<void> = Promise.resolve();
  private infoCache: Promise<RobotInfo> | null = null;
  private runningFlag = false;
  private xppActiveFlag = false;
  private closed = false;
  /** True while a Bluetooth `stopByReset` is in progress. */
  private resetting = false;

  // XPP var_update rate limit state.
  private lastVarUpdateAt = -Infinity;
  private pendingValues = new Map<number, XppValue>();
  private pendingTimer: unknown = null;

  constructor(transport: Transport, opts: { expectedId?: string; clientId?: string } = {}) {
    this.transport = transport;
    this.expectedId = opts.expectedId?.toLowerCase() ?? null;
    this.clientId = opts.clientId ?? null;
    // Wi-Fi: the open console socket is the lease. USB/Bluetooth claim it before the first command.
    this.controlInfo =
      transport.kind === "wifi"
        ? { state: "controller", holder: null, reason: null }
        : { state: "pending", holder: null, reason: null };

    // Console bytes pass through the XPP filter; frames go to `onXpp`.
    const filter = this.filter;
    const adapter: ByteFilter = {
      push: (data) => {
        const r = filter.push(data);
        for (const f of r.frames) this.handleXpp(f);
        return r.console;
      },
      flush: () => filter.flush(),
      get holding() {
        return filter.holding;
      },
    };
    // The `RawRepl` sees the transport through a view whose `onData` is fed by the lease filter.
    const dataListeners = this.dataListeners;
    const filtered = new Proxy(transport, {
      get(target, prop) {
        if (prop === "onData") return (cb: (data: Uint8Array) => void) => dataListeners.add(cb);
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    transport.onData((data) => this.handleTransportData(data));
    this.repl = new RawRepl(filtered, { filter: adapter });
    this.repl.onConsole((data) => this.consoleListeners.emit(data));
    transport.onXppData((data) => {
      for (const f of this.filter.pushXppOnly(data)) this.handleXpp(f);
    });
    transport.onClose((reason) => this.handleTransportClose(reason));
  }

  /** Lease filter stage: removes notices, reacts to them, passes the rest on. */
  private handleTransportData(data: Uint8Array): void {
    const r = this.leaseFilter.push(data);
    for (const n of r.notices) this.handleLeaseNotice(n.transport, n.clientId);
    if (r.bytes.length) this.dataListeners.emit(r.bytes);
    clearTimer(this.leaseRecheck);
    this.leaseRecheck = null;
    if (this.leaseFilter.holding) {
      // Release a held partial notice that never completes.
      this.leaseRecheck = setTimer(() => {
        this.leaseRecheck = null;
        this.handleTransportData(new Uint8Array(0));
      }, 220);
    }
  }

  /** Another client took over (#131): this session becomes read-only. */
  private handleLeaseNotice(transport: TransportKind, clientId: string): void {
    if (this.transport.kind === "wifi" || !this.clientId || clientId === this.clientId) return;
    if (this.controlInfo.state === "pending") return;
    this.setControl({ state: "read_only", holder: transport, reason: "taken_over" });
    if (this.runningFlag) {
      // Stop following the program; nothing is sent to the robot.
      this.takenOverDuringRun = true;
      this.repl.abort(new RobotBusyError(READ_ONLY_MESSAGE));
    }
  }

  get transportKind(): TransportKind {
    return this.transport.kind;
  }

  get running(): boolean {
    return this.runningFlag;
  }

  get xppActive(): boolean {
    return this.xppActiveFlag;
  }

  // -------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------

  onConsole(cb: (data: Uint8Array) => void): () => void {
    return this.consoleListeners.add(cb);
  }

  onClose(cb: (reason: CloseReason) => void): () => void {
    return this.closeListeners.add(cb);
  }

  onXpp(cb: (msg: XppMessage) => void): () => void {
    return this.xppListeners.add(cb);
  }

  onXppActive(cb: (active: boolean) => void): () => void {
    return this.xppActiveListeners.add(cb);
  }

  /**
   * Sets the XPP active window without a PROGRAM_START / end of program on this
   * session: used by the app's ManagedSession when it adopts a running program
   * after a USB <-> Wi-Fi switch (the PROGRAM_START arrived on the old link).
   */
  adoptXpp(active: boolean): void {
    this.setXppActive(active);
  }

  private handleXpp(msg: XppMessage): void {
    if (msg.type === "program_start") this.setXppActive(true);
    this.xppListeners.emit(msg);
    if (msg.type === "program_end") this.setXppActive(false);
  }

  private setXppActive(active: boolean): void {
    if (this.xppActiveFlag === active) return;
    this.xppActiveFlag = active;
    if (!active) {
      clearTimer(this.pendingTimer);
      this.pendingTimer = null;
      this.pendingValues.clear();
    }
    this.xppActiveListeners.emit(active);
  }

  private handleTransportClose(reason: CloseReason): void {
    // A Bluetooth stop resets the robot on purpose; the transport reconnects.
    if (this.resetting && reason.code === "reset") return;
    if (this.closed) return;
    this.closed = true;
    this.setXppActive(false);
    this.closeListeners.emit(reason);
  }

  // -------------------------------------------------------------------------
  // Controller lease (#131)
  // -------------------------------------------------------------------------

  get control(): ControlInfo {
    return this.controlInfo;
  }

  onControl(cb: (c: ControlInfo) => void): () => void {
    return this.controlListeners.add(cb);
  }

  private setControl(next: ControlInfo): void {
    const c = this.controlInfo;
    if (c.state === next.state && c.holder === next.holder && c.reason === next.reason) return;
    this.controlInfo = next;
    this.controlListeners.emit(next);
  }

  /** Throws `RobotBusyError` while this session is read-only. */
  private assertWritable(): void {
    if (this.controlInfo.state === "read_only") throw new RobotBusyError(READ_ONLY_MESSAGE);
  }

  /**
   * Claims the controller lease (see the spec). Wi-Fi sessions and sessions
   * without a client id are always controller. Idle check, optional
   * interrupt (takeover), then `SNIPPET_LEASE_CLAIM`.
   */
  claimControl(takeover = false): Promise<ControlInfo> {
    // Already controller (including the session that is running a program).
    if (this.controlInfo.state === "controller" || this.runningFlag) return Promise.resolve(this.controlInfo);
    return this.command(() => this.doClaim(takeover), { bypass: true });
  }

  /** The claim itself; runs inside the command queue. */
  private async doClaim(takeover: boolean): Promise<ControlInfo> {
    const clientId = this.clientId;
    const kind = this.transport.kind;
    if (!clientId || kind === "wifi") {
      this.setControl({ state: "controller", holder: null, reason: null });
      return this.controlInfo;
    }
    if (!takeover && !(await this.replIsIdle())) {
      this.setControl({ state: "read_only", holder: null, reason: "running" });
      return this.controlInfo;
    }
    if (takeover && this.controlInfo.reason === "running") await this.interruptForeignProgram();
    const out = await this.inRawRepl(() => this.execOk(SNIPPET_LEASE_CLAIM(clientId, kind, takeover)));
    const claim = parseLeaseClaim(out);
    if (claim.r === "busy") this.setControl({ state: "read_only", holder: claim.t, reason: "busy" });
    else this.setControl({ state: "controller", holder: null, reason: null });
    return this.controlInfo;
  }

  /** Writes `"\r"` and waits up to 500 ms for the console to end with `>>> `. */
  private async replIsIdle(): Promise<boolean> {
    let tail = "";
    const off = this.repl.onConsole((data) => {
      tail = (tail + utf8Decode(data)).slice(-16);
    });
    try {
      await this.transport.write(utf8Encode("\r"));
      const deadline = Date.now() + LEASE_IDLE_CHECK_MS;
      while (!tail.endsWith(">>> ") && Date.now() < deadline) await sleep(10);
      return tail.endsWith(">>> ");
    } finally {
      off();
    }
  }

  /** The interrupt sequence of `stop()` for a program this session did not start. */
  private async interruptForeignProgram(): Promise<void> {
    if (this.transport.interruptStopsProgram) {
      for (let attempt = 0; attempt < STOP_ATTEMPTS; attempt++) {
        await this.transport.interrupt();
        await sleep(STOP_WAIT_MS / STOP_ATTEMPTS);
      }
    } else if (this.transport.stopByReset) {
      this.resetting = true;
      try {
        await this.transport.stopByReset();
      } finally {
        this.resetting = false;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Command queue
  // -------------------------------------------------------------------------

  /**
   * Runs `task` after all earlier commands. Rejects with `RobotBusyError`
   * while a program runs (checked at call time and again when it starts),
   * and with `TransportClosedError` once the session is closed.
   */
  private command<T>(task: () => Promise<T>, opts: { bypass?: boolean; infoOk?: boolean } = {}): Promise<T> {
    const check = () => {
      if (this.closed || !this.transport.isOpen) throw new TransportClosedError();
      if (opts.bypass) return;
      const c = this.controlInfo;
      // `info()` is allowed after a `busy` claim: the REPL was just seen idle.
      if (c.state === "read_only" && !(opts.infoOk && c.reason === "busy")) throw new RobotBusyError(READ_ONLY_MESSAGE);
      if (this.runningFlag) throw new RobotBusyError("A program is running");
    };
    try {
      check();
    } catch (e) {
      return Promise.reject(e);
    }
    const result = this.queueTail.then(async () => {
      check();
      // The first command of a USB/Bluetooth session claims the lease first.
      if (!opts.bypass && this.controlInfo.state === "pending") {
        await this.doClaim(false);
        check();
      }
      return task();
    });
    this.queueTail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  /** `enter()` → `body()` → `exit()` (exit also on failure). */
  private async inRawRepl<T>(body: () => Promise<T>): Promise<T> {
    await this.repl.enter();
    try {
      return await body();
    } finally {
      await this.repl.exit();
    }
  }

  /** Runs one snippet in raw mode; throws on a traceback. */
  private async execOk(code: string, path?: string, timeoutMs?: number): Promise<string> {
    const r = await this.repl.exec(code, timeoutMs);
    if (r.stderr) throw errorFromTraceback(r.stderr, path);
    return r.stdout;
  }

  // -------------------------------------------------------------------------
  // Info
  // -------------------------------------------------------------------------

  /** Cached `refreshInfo()` (failures are not cached). */
  info(): Promise<RobotInfo> {
    return this.infoCache ?? this.refreshInfo();
  }

  /**
   * Runs `SNIPPET_INFO`. If `expectedId` is set and differs, closes the
   * transport and throws `RobotMismatchError`.
   */
  refreshInfo(): Promise<RobotInfo> {
    const p = this.command(
      async () => {
        const info = parseInfoOutput(await this.inRawRepl(() => this.execOk(SNIPPET_INFO)));
        if (this.expectedId && info.id !== this.expectedId) {
          await this.close();
          throw new RobotMismatchError(`Expected robot ${this.expectedId}, reached ${info.id}`);
        }
        return info;
      },
      { infoOk: true },
    );
    this.infoCache = p;
    p.catch(() => {
      if (this.infoCache === p) this.infoCache = null;
    });
    return p;
  }

  // -------------------------------------------------------------------------
  // Exec / run / stop
  // -------------------------------------------------------------------------

  exec(code: string, timeoutMs?: number): Promise<ExecResult> {
    return this.command(() => this.inRawRepl(() => this.repl.exec(code, timeoutMs)));
  }

  /**
   * Runs a program file. Output (with XPP frames removed) streams to
   * `onOutput`; a traceback in stderr is also passed to `onOutput` so the
   * console shows it. Resolves when the program ends or is stopped.
   *
   * `source` is sent as is, after the clean-up and followed by the motor reset, rather than
   * wrapped in one snippet: that would hold a long program in the robot's memory twice.
   */
  run(path: string, onOutput: (data: Uint8Array) => void, source?: string): Promise<ExecResult> {
    return this.command(async () => {
      this.runningFlag = true;
      this.takenOverDuringRun = false;
      const collected: Uint8Array[] = [];
      const output = (data: Uint8Array) => {
        collected.push(data);
        onOutput(data);
      };
      try {
        await this.repl.enter();
        try {
          if (source !== undefined) await this.repl.exec(SNIPPET_PREPARE_RUN);
          const result = await this.repl.execFollow(source ?? snippetRun(path), output);
          if (result.stderr) onOutput(utf8Encode(result.stderr));
          if (source !== undefined) await this.repl.exec(SNIPPET_RESET_BOT);
          return result;
        } catch (e) {
          if (this.takenOverDuringRun) {
            // Another device took over: stop following, send nothing.
            onOutput(utf8Encode(TAKEN_OVER_STDERR));
            return { stdout: utf8Decode(concatBytes(...collected)), stderr: TAKEN_OVER_STDERR };
          }
          if (this.resetting || (e instanceof TransportClosedError && e.reason.code === "reset")) {
            // Bluetooth stop: the robot reset, so the program is gone.
            return { stdout: utf8Decode(concatBytes(...collected)), stderr: STOPPED_BY_RESET };
          }
          throw e;
        } finally {
          // Leaves raw mode (or, after a reset, just stops capturing bytes).
          await this.repl.exit();
        }
      } finally {
        this.runningFlag = false;
        this.setXppActive(false);
      }
    });
  }

  /**
   * Stops the running program (no-op when nothing runs).
   *  - USB/Wi-Fi: `interrupt()`, wait up to 300 ms for `run()` to end, at most
   *    3 times; `RobotTimeoutError` if it still runs after 3 s. Then runs
   *    `SNIPPET_RESET_BOT` as a normal command (motors keep their last effort
   *    after Ctrl-C alone).
   *  - Bluetooth: `transport.stopByReset()`; the robot reboots and the official
   *    `main.py` skips the last program, so the motors stop on reboot.
   */
  async stop(): Promise<void> {
    this.assertWritable();
    if (!this.runningFlag) return;
    if (this.transport.interruptStopsProgram) {
      const started = Date.now();
      for (let attempt = 0; attempt < STOP_ATTEMPTS && this.runningFlag; attempt++) {
        await this.transport.interrupt();
        await this.waitForProgramEnd(STOP_WAIT_MS);
      }
      const left = STOP_TIMEOUT_MS - (Date.now() - started);
      if (this.runningFlag && left > 0) await this.waitForProgramEnd(left);
      if (this.runningFlag) throw new RobotTimeoutError("The program did not stop");
      await this.command(() => this.inRawRepl(() => this.execOk(SNIPPET_RESET_BOT)));
      return;
    }
    if (!this.transport.stopByReset) throw new RobotError("unsupported", "This transport cannot stop programs");
    this.resetting = true;
    try {
      // The `reset` close fails the program's pending read, so `run()`
      // resolves with STOPPED_BY_RESET; then the transport reconnects.
      await this.transport.stopByReset();
      await this.waitForProgramEnd(STOP_TIMEOUT_MS);
    } finally {
      this.resetting = false;
    }
  }

  /** Waits until `run()` finished (running cleared) or `ms` passed. */
  private async waitForProgramEnd(ms: number): Promise<void> {
    const deadline = Date.now() + ms;
    while (this.runningFlag && Date.now() < deadline) {
      await sleep(Math.min(10, Math.max(1, deadline - Date.now())));
    }
  }

  // -------------------------------------------------------------------------
  // Files
  // -------------------------------------------------------------------------

  private get fast(): boolean {
    return this.transport.kind !== "bluetooth";
  }

  listDir(path: string): Promise<DirEntry[]> {
    return this.command(() => this.inRawRepl(async () => parseListDir(await this.execOk(snippetListDir(path), path))));
  }

  readFile(path: string, onProgress?: (done: number, total: number) => void): Promise<Uint8Array> {
    return this.command(() =>
      this.inRawRepl(async () => {
        const total = Number((await this.execOk(snippetStat(path), path)).trim());
        if (!(total >= 0)) throw new RobotError("not_found", `No such file: ${path}`);
        const chunk = this.fast ? READ_CHUNK.fast : READ_CHUNK.bluetooth;
        const out = new Uint8Array(total);
        let done = 0;
        onProgress?.(0, total);
        while (done < total) {
          const b64 = await this.execOk(snippetReadFileChunk(path, done, Math.min(chunk, total - done)), path);
          const bytes = base64Decode(b64.trim());
          if (bytes.length === 0) break; // file shrank meanwhile
          out.set(bytes.subarray(0, total - done), done);
          done += bytes.length;
          onProgress?.(Math.min(done, total), total);
        }
        return done >= total ? out : out.slice(0, done);
      }),
    );
  }

  /**
   * Writes to `path + ".tmp"` in chunks, then renames it to `path`, so an
   * interrupted upload never leaves a half-written file at `path`.
   */
  writeFile(path: string, data: Uint8Array, onProgress?: (done: number, total: number) => void): Promise<void> {
    return this.command(() =>
      this.inRawRepl(async () => {
        const tmp = path + ".tmp";
        const chunk = this.fast ? WRITE_CHUNK.fast : WRITE_CHUNK.bluetooth;
        onProgress?.(0, data.length);
        let offset = 0;
        do {
          const piece = data.subarray(offset, offset + chunk);
          await this.execOk(snippetWriteFileChunk(tmp, offset, base64Encode(piece)), tmp);
          offset += piece.length;
          onProgress?.(offset, data.length);
        } while (offset < data.length);
        await this.execOk(snippetRename(tmp, path), path);
      }),
    );
  }

  rename(src: string, dst: string): Promise<void> {
    return this.command(() => this.inRawRepl(async () => void (await this.execOk(snippetRename(src, dst), src))));
  }

  remove(path: string): Promise<void> {
    return this.command(() => this.inRawRepl(async () => void (await this.execOk(snippetRemove(path), path))));
  }

  mkdir(path: string): Promise<void> {
    return this.command(() => this.inRawRepl(async () => void (await this.execOk(snippetMkdir(path), path))));
  }

  // -------------------------------------------------------------------------
  // Console, identify, XPP, close
  // -------------------------------------------------------------------------

  /** Keystrokes go straight to the transport (not queued). */
  consoleWrite(data: Uint8Array): Promise<void> {
    if (this.controlInfo.state === "read_only") return Promise.reject(new RobotBusyError(READ_ONLY_MESSAGE));
    return this.transport.write(data);
  }

  /**
   * Wi-Fi: `POST /xrp/identify` (works while running). USB/Bluetooth:
   * `SNIPPET_IDENTIFY` as a command (rejected while running).
   */
  identify(): Promise<void> {
    const host = (this.transport as { host?: unknown }).host;
    if (this.transport.kind === "wifi" && typeof host === "string") return postIdentify(host);
    if (this.controlInfo.state === "read_only") return Promise.reject(new RobotBusyError(READ_ONLY_MESSAGE));
    return this.command(() => this.inRawRepl(async () => void (await this.execOk(SNIPPET_IDENTIFY, undefined, 10000))));
  }

  /**
   * Sends one XPP message while `xppActive` (no-op otherwise). `var_update`s
   * sent less than 50 ms after the previous one are merged per id (latest
   * value wins) and sent when the 50 ms have passed.
   */
  async sendXpp(msg: XppMessage): Promise<void> {
    this.assertWritable();
    if (!this.xppActiveFlag) return;
    if (msg.type !== "var_update") {
      await this.transport.writeXpp(encodeXpp(msg));
      return;
    }
    for (const v of msg.values) this.pendingValues.set(v.id, v);
    const wait = this.lastVarUpdateAt + XPP_MIN_INTERVAL_MS - Date.now();
    if (wait <= 0 && this.pendingTimer === null) {
      await this.flushVarUpdates();
    } else if (this.pendingTimer === null) {
      this.pendingTimer = setTimer(() => {
        this.pendingTimer = null;
        void this.flushVarUpdates().catch(() => undefined);
      }, Math.max(0, wait));
    }
  }

  /** Sends the merged pending values as one `var_update`. */
  private async flushVarUpdates(): Promise<void> {
    if (!this.xppActiveFlag || this.pendingValues.size === 0) return;
    const values = [...this.pendingValues.values()];
    this.pendingValues.clear();
    this.lastVarUpdateAt = Date.now();
    await this.transport.writeXpp(encodeXpp({ type: "var_update", values }));
  }

  /** Leaves raw mode if inside it, then closes the transport. */
  async close(): Promise<void> {
    clearTimer(this.pendingTimer);
    this.pendingTimer = null;
    clearTimer(this.leaseRecheck);
    this.leaseRecheck = null;
    // Give the lease back (best effort, at most 1 s).
    if (
      this.controlInfo.state === "controller" &&
      this.clientId &&
      this.transport.kind !== "wifi" &&
      this.transport.isOpen &&
      !this.closed &&
      !this.runningFlag
    ) {
      const id = this.clientId;
      const release = this.command(() => this.inRawRepl(() => this.execOk(SNIPPET_LEASE_RELEASE(id)))).catch(() => undefined);
      await Promise.race([release, sleep(1000)]);
    }
    if (this.repl.inRawMode && this.transport.isOpen && !this.runningFlag) {
      await Promise.race([this.repl.exit().catch(() => undefined), sleep(500)]);
    }
    await this.transport.close();
    // A transport that was already closed fires no event; close the session anyway.
    this.handleTransportClose({ code: "user", message: "Closed by the user" });
  }
}
