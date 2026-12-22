/**
 * `FakeRobot`: a simulated XRP running MicroPython, for tests in every
 * project (see `specs/connection.md` → "tests/core/connection/fake-robot.ts").
 *
 * `fake.transport` is a real `Transport` (it extends core's `BaseTransport`)
 * whose far end behaves like the MicroPython REPL of an XRP:
 *
 *  - Friendly REPL: echoes typed characters, answers `\r` with a new `>>> `
 *    prompt (evaluating a few trivial expressions), Ctrl-C → `\r\n>>> `,
 *    Ctrl-A → raw REPL, Ctrl-B → the friendly banner.
 *  - Raw REPL, byte-exact with a real XRP (MicroPython 1.25, measured):
 *      `\x01`          → `raw REPL; CTRL-B to exit\r\n>`
 *      code + `\x04`   → `OK` <stdout> `\x04` <stderr> `\x04` `>`
 *      `\x02`          → `\r\nMicroPython v1.25.0-preview… \r\n>>> `
 *  - Code is not run as Python. It is matched against handlers: the snippets
 *    of `core/src/connection/snippets.ts` are built in, other modules register
 *    theirs with `fake.handle(templatePrefix, fn)`, and a tiny interpreter
 *    understands `print(<literal>)` and `raise Name('msg')`. Anything else
 *    fails with a `NotImplementedError` traceback, so unexpected robot
 *    traffic is visible in tests.
 *  - An in-memory filesystem (`fake.files`, `fake.dirs`) backs the file
 *    snippets, `SNIPPET_INFO` (config file, XRPLib and service versions) and
 *    `snippetRun` (programs).
 *  - Programs (`fake.setProgram(path, behavior)`) run until they end or are
 *    interrupted: USB by a `0x03` byte, Wi-Fi by the text frame `"I"` (a
 *    `0x03` byte in Wi-Fi binary data does **not** interrupt), Bluetooth only
 *    by the official stop message, which resets the robot (the transport
 *    closes with `reset` and `stopByReset()` reconnects). An XPP program first
 *    emits PROGRAM_START and VAR_DEF frames and, like the official
 *    `puppet.py`, turns Ctrl-C off: the first `0x03` outside a frame only
 *    ends XPP polling, the next one interrupts.
 *  - Bluetooth output is cut into 200-byte packets and each packet is
 *    truncated to `mtu - 3` bytes (official bug B1).
 *  - Robot traffic is recorded: `fake.commands` (every executed code string,
 *    in order), `fake.received` (console bytes as written), `fake.textFrames`
 *    (Wi-Fi text frames), `fake.stopMessages` (Bluetooth stop messages),
 *    `fake.xppReceived` (decoded client → robot XPP messages).
 *  - The transport asserts that no write piece exceeds `maxWriteChunk` and
 *    that pieces are never written concurrently (it throws otherwise).
 *
 * Typical use:
 *
 *   const fake = new FakeRobot({ kind: "usb", files: { "/main.py": "print(1)" } });
 *   await fake.transport.open();
 *   const session = new ReplRobotSession(fake.transport);
 *   expect(await session.listDir("/")).toEqual([...]);
 *   expect(fake.commands).toContain(snippetListDir("/"));
 */

import {
  BaseTransport,
  SNIPPET_IDENTIFY,
  SNIPPET_INFO,
  SNIPPET_LEASE_CLAIM,
  SNIPPET_LEASE_RELEASE,
  SNIPPET_PREPARE_RUN,
  SNIPPET_RESET_BOT,
  XppFilter,
  base64Decode,
  base64Encode,
  defaultName,
  encodeXpp,
  parseSnippetCall,
  shortIdFromId,
  snippetListDir,
  snippetMkdir,
  snippetReadFileChunk,
  snippetRemove,
  snippetRename,
  snippetRun,
  snippetStat,
  snippetWriteFileChunk,
  utf8Decode,
  utf8Encode,
  type CloseReason,
  type SnippetArg,
  type TransportKind,
  type XppMessage,
  type XppPermissions,
  type XppVarType,
} from "../../../core/src/index";

// ---------------------------------------------------------------------------
// Constants (byte-exact copies of what a real XRP prints)
// ---------------------------------------------------------------------------

const RAW_BANNER = "raw REPL; CTRL-B to exit\r\n>";
export const FAKE_FRIENDLY_BANNER =
  '\r\nMicroPython v1.25.0-preview.beta06 on 2025-02-17; SparkFun XRP Controller with RP2350\r\nType "help()" for more information.\r\n>>> ';
/** The official Bluetooth stop message (built from two parts, see `webbluetooth.ts`). */
export const BLE_STOP_MESSAGE = "##XRPSTOP#" + "#";

/** Builds a MicroPython-style traceback (as printed in the raw REPL's stderr). */
export function fakeTraceback(errorLine: string, where = 'File "<stdin>", line 1, in <module>'): string {
  return `Traceback (most recent call last):\r\n  ${where}\r\n${errorLine}\r\n`;
}

const ENOENT = "OSError: [Errno 2] ENOENT";
const EEXIST = "OSError: [Errno 17] EEXIST";
const ENOTEMPTY = "OSError: [Errno 39] ENOTEMPTY";
const KEYBOARD_INTERRUPT = "KeyboardInterrupt: ";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface FakeRobotOptions {
  /** `machine.unique_id()` hex. */
  id?: string;
  /** Initial files: path → text (UTF-8) or bytes. Parent directories are created. */
  files?: Record<string, string | Uint8Array>;
  /** Which transport the fake simulates. */
  kind?: TransportKind;
  /** Bluetooth ATT MTU (default 247: no truncation). Output packets are cut to `mtu - 3`. */
  mtu?: number;
  model?: string;
  firmware?: string;
  /** Wi-Fi hostname/IP of the robot (Wi-Fi transport `host`). */
  host?: string;
  /** Wi-Fi interface state reported by `SNIPPET_INFO`. */
  wifi?: { connected: boolean; ip: string | null };
  /** Number of Ctrl-A requests to ignore (to test `enter()` retries). */
  missBanners?: number;
  /** Delay of each write piece in ms (default 0: one microtask). */
  writeDelayMs?: number;
  /** `false`: the robot has no XRP local service, so lease claims print `none` (#131). */
  service?: boolean;
}

/** What a code handler returns: stdout text, or both streams. */
export type FakeExecResult = string | { stdout?: string; stderr?: string } | void;

/** Context passed to code handlers and program behaviors. */
export interface FakeExecContext {
  robot: FakeRobot;
  /** The executed code. */
  code: string;
  /** Arguments when the code is a `snippetCall` snippet, else `null`. */
  args: SnippetArg[] | null;
  /** Streams `text + "\r\n"` to stdout now. */
  print(text: string): void;
  /** Streams raw stdout bytes now. */
  write(data: string | Uint8Array): void;
  /** Sleeps; rejects with `FakeInterrupt` when the program is interrupted. */
  sleep(ms: number): Promise<void>;
  /** True once interrupted. */
  readonly interrupted: boolean;
  /**
   * Starts XPP like `puppet.py` (`Puppet.start()` + program start): sends
   * PROGRAM_START and a VAR_DEF per custom variable, turns Ctrl-C off (USB)
   * and starts reading XPP frames from the input.
   */
  xppStart(vars?: { name: string; varType: XppVarType; permissions: XppPermissions; id: number }[]): void;
  /** Sends one XPP message robot → client (console stream, or `XPP.tx` on Bluetooth). */
  xppSend(msg: XppMessage): void;
  /** Sends PROGRAM_END and stops XPP polling (Ctrl-C back on). */
  xppEnd(): void;
}

export type FakeHandler = (code: string, ctx: FakeExecContext) => FakeExecResult | Promise<FakeExecResult>;

/** A program behavior for `setProgram`. */
export type FakeProgram = (ctx: FakeExecContext) => Promise<void>;

/** Thrown inside programs by `ctx.sleep` when they are interrupted. */
export class FakeInterrupt extends Error {
  constructor() {
    super("KeyboardInterrupt");
  }
}

/** Thrown inside programs when the robot resets or the link drops (no more output). */
class FakeAbort extends Error {}

/** State of the code currently executing in the raw REPL. */
interface Execution {
  interrupted: boolean;
  aborted: boolean;
  /** Ctrl-C enabled (`kbd_intr(3)`); `puppet.py` turns it off while polling. */
  kbdIntr: boolean;
  /** `puppet.py` is reading XPP frames from stdin. */
  xppPolling: boolean;
  /** Wakes sleeping program code on interrupt/abort. */
  wakers: Set<() => void>;
}

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

/** The client end of the fake link. A real `BaseTransport`, so its queueing is exercised too. */
export class FakeTransport extends BaseTransport {
  readonly kind: TransportKind;
  readonly maxWriteChunk: number;
  readonly interruptStopsProgram: boolean;
  /** Wi-Fi only: the robot address (used by the session for `/xrp/identify`). */
  readonly host?: string;
  /** Bluetooth only (see `Transport.stopByReset`). */
  stopByReset?: () => Promise<void>;
  /** Set to make the next `open()` fail with this error. */
  failNextOpen: Error | null = null;

  private readonly robot: FakeRobot;
  private inFlight = 0;

  constructor(robot: FakeRobot, kind: TransportKind, host: string) {
    super();
    this.robot = robot;
    this.kind = kind;
    this.maxWriteChunk = kind === "usb" ? 256 : kind === "wifi" ? 1024 : 200;
    this.interruptStopsProgram = kind !== "bluetooth";
    if (kind === "wifi") this.host = host;
    if (kind === "bluetooth") this.stopByReset = () => this.bleStopByReset();
  }

  protected async openImpl(): Promise<void> {
    const err = this.failNextOpen;
    this.failNextOpen = null;
    if (err) throw err;
    this.robot.linkUp();
  }

  protected async closeImpl(): Promise<void> {
    this.robot.linkDown();
  }

  protected async writeChunk(piece: Uint8Array): Promise<void> {
    if (piece.length > this.maxWriteChunk) {
      throw new Error(`FakeTransport: write of ${piece.length} bytes exceeds maxWriteChunk ${this.maxWriteChunk}`);
    }
    if (this.inFlight > 0) throw new Error("FakeTransport: concurrent writeChunk calls");
    this.inFlight++;
    try {
      await this.robot.writeDelay();
      this.robot.receive(piece.slice());
    } finally {
      this.inFlight--;
    }
  }

  async interrupt(): Promise<void> {
    if (this.kind === "bluetooth") throw new Error("Bluetooth cannot interrupt a program; use stopByReset()");
    if (this.kind === "wifi") {
      if (!this.isOpen) throw this.closedError();
      this.robot.receiveText("I");
      return;
    }
    await this.write(utf8Encode("\r\x03"));
  }

  async writeXpp(frame: Uint8Array): Promise<void> {
    if (this.kind !== "bluetooth") return this.write(frame);
    if (!this.isOpen) throw this.closedError();
    this.robot.receiveXppRx(frame.slice());
  }

  /** Bluetooth stop: stop message, wait for the `reset` close, reconnect. */
  private async bleStopByReset(): Promise<void> {
    const closed = new Promise<void>((resolve) => {
      const off = this.onClose(() => {
        off();
        resolve();
      });
    });
    // The robot resets while the write is acknowledged: ignore a rejection.
    await this.write(utf8Encode(BLE_STOP_MESSAGE)).catch(() => undefined);
    await closed;
    await new Promise((r) => setTimeout(r, 5));
    await this.open();
  }

  // Hooks used by the robot side -------------------------------------------

  /** Robot → client console bytes. */
  deliver(data: Uint8Array): void {
    if (this.isOpen) this.emitData(data);
  }

  /** Robot → client `XPP.tx` notification (Bluetooth). */
  deliverXpp(data: Uint8Array): void {
    if (this.isOpen) this.emitXppData(data);
  }

  /** Closes the link from the robot side with `reason`. */
  drop(reason: CloseReason): void {
    this.handleClose(reason);
  }
}

// ---------------------------------------------------------------------------
// Robot
// ---------------------------------------------------------------------------

export class FakeRobot {
  readonly id: string;
  readonly shortId: string;
  readonly kind: TransportKind;
  readonly transport: FakeTransport;
  model: string;
  firmware: string;
  mtu: number;
  wifi: { connected: boolean; ip: string | null };
  /** Ctrl-A requests still to ignore. */
  missBanners: number;

  /** Files: absolute path → content. */
  readonly files = new Map<string, Uint8Array>();
  /** Directories (absolute paths, `/` included). */
  readonly dirs = new Set<string>(["/"]);

  // Recorded traffic ---------------------------------------------------------
  /** Every code string executed in the raw REPL, in order. */
  readonly commands: string[] = [];
  /** Every console piece written by the client, in order. */
  readonly received: Uint8Array[] = [];
  /** Wi-Fi text frames received. */
  readonly textFrames: string[] = [];
  /** Bluetooth stop messages received (each exactly as written). */
  readonly stopMessages: Uint8Array[] = [];
  /** Client → robot XPP messages decoded while a program polled XPP. */
  readonly xppReceived: XppMessage[] = [];
  /** Raw frames written to Bluetooth `XPP.rx`. */
  readonly xppRxWrites: Uint8Array[] = [];
  /** Bytes a running program read from stdin (non-XPP input). */
  readonly stdin: number[] = [];
  /** Every console byte received while code was executing (stdin, XPP, Ctrl-C…). */
  readonly execInput: number[] = [];
  /** Number of motor resets (`SNIPPET_RESET_BOT` or the `finally` of `snippetRun`). */
  resetBotCount = 0;
  /** Number of `SNIPPET_IDENTIFY` runs. */
  identifyCount = 0;
  /** Number of robot resets (Bluetooth stop). */
  resetCount = 0;
  /** The controller lease holder (#131), like XRP local's `Lease`. */
  lease: { clientId: string; transport: TransportKind } | null = null;
  /** False when the fake simulates a robot without the service (claims print `none`). */
  readonly service: boolean;

  // REPL state ---------------------------------------------------------------
  private mode: "friendly" | "raw" = "friendly";
  private rawLine: number[] = [];
  private friendlyLine = "";
  private execution: Execution | null = null;
  private readonly handlers: { prefix: string; fn: FakeHandler }[] = [];
  private readonly programs = new Map<string, FakeProgram>();
  private readonly execListeners = new Set<(code: string) => void>();
  private readonly xppParser = new XppFilter();
  private outChain: Promise<void> = Promise.resolve();
  private readonly writeDelayMs: number;

  constructor(opts: FakeRobotOptions = {}) {
    this.id = (opts.id ?? "bd545c596a4d500a").toLowerCase();
    this.shortId = shortIdFromId(this.id);
    this.kind = opts.kind ?? "usb";
    this.model = opts.model ?? "SparkFun XRP Controller with RP2350";
    this.firmware = opts.firmware ?? "1.25.0-preview";
    this.mtu = opts.mtu ?? 247;
    this.wifi = opts.wifi ?? { connected: false, ip: null };
    this.missBanners = opts.missBanners ?? 0;
    this.writeDelayMs = opts.writeDelayMs ?? 0;
    this.service = opts.service ?? true;
    for (const [path, content] of Object.entries(opts.files ?? {})) this.writeFile(path, content);
    this.transport = new FakeTransport(this, this.kind, opts.host ?? "10.0.0.2");
  }

  // -------------------------------------------------------------------------
  // Public helpers for tests
  // -------------------------------------------------------------------------

  /**
   * Registers a handler for code starting with `templatePrefix` (for a
   * `snippetCall` snippet: its template, i.e. the text before the call line).
   * Later registrations win, and custom handlers win over built-ins.
   */
  handle(templatePrefix: string, fn: FakeHandler): void {
    this.handlers.unshift({ prefix: templatePrefix, fn });
  }

  /** Defines what `snippetRun(path)` does (the file need not exist). */
  setProgram(path: string, program: FakeProgram): void {
    this.programs.set(path, program);
  }

  /** Called with each code string before it executes (may e.g. `disconnect()`). */
  onExec(cb: (code: string) => void): () => void {
    this.execListeners.add(cb);
    return () => this.execListeners.delete(cb);
  }

  /** Creates or replaces a file (parent directories are created). */
  writeFile(path: string, content: string | Uint8Array): void {
    const p = normPath(path);
    this.files.set(p, typeof content === "string" ? utf8Encode(content) : content.slice());
    for (let d = parentOf(p); d !== null; d = parentOf(d)) this.dirs.add(d);
  }

  /** File content as text, or `null` if missing. */
  readText(path: string): string | null {
    const data = this.files.get(normPath(path));
    return data ? utf8Decode(data) : null;
  }

  /** True while code executes in the raw REPL (e.g. a program runs). */
  get busy(): boolean {
    return this.execution !== null;
  }

  /** Drops the link from the robot side (USB unplugged, Wi-Fi lost…). */
  disconnect(code: CloseReason["code"] = "device_lost"): void {
    this.abortExecution();
    this.transport.drop({ code, message: "FakeRobot disconnected (" + code + ")" });
  }

  /** Program: prints each line, `intervalMs` apart, then ends. */
  static programPrinting(lines: string[], intervalMs = 50): FakeProgram {
    return async (ctx) => {
      for (let i = 0; i < lines.length; i++) {
        if (i > 0) await ctx.sleep(intervalMs);
        ctx.print(lines[i]);
      }
    };
  }

  /**
   * Program: prints `tick <n>` every `intervalMs` until interrupted. With
   * `xpp`, first starts XPP like `puppet.py` (PROGRAM_START, a VAR_DEF for a
   * custom variable `speed` id 38, Ctrl-C off until the first `0x03`).
   */
  static programLoop(opts: { intervalMs?: number; xpp?: boolean } = {}): FakeProgram {
    const intervalMs = opts.intervalMs ?? 10;
    return async (ctx) => {
      if (opts.xpp) ctx.xppStart([{ name: "speed", varType: 2, permissions: 3, id: 38 }]);
      for (let n = 0; ; n++) {
        ctx.print("tick " + n);
        await ctx.sleep(intervalMs);
      }
    };
  }

  // -------------------------------------------------------------------------
  // Link events (called by FakeTransport)
  // -------------------------------------------------------------------------

  /** @internal */
  linkUp(): void {
    // Nothing to do: the REPL keeps its state across connections.
  }

  /** @internal The client closed the link: a running exec keeps running on a real robot, but nobody reads it. */
  linkDown(): void {
    this.abortExecution();
  }

  /** @internal */
  async writeDelay(): Promise<void> {
    if (this.writeDelayMs > 0) await new Promise((r) => setTimeout(r, this.writeDelayMs));
    else await Promise.resolve();
  }

  // -------------------------------------------------------------------------
  // Input
  // -------------------------------------------------------------------------

  /** @internal Console bytes from the client. */
  receive(data: Uint8Array): void {
    this.received.push(data);
    if (this.kind === "bluetooth" && utf8Decode(data) === BLE_STOP_MESSAGE) {
      // Intercepted by the official `ble/blerepl.py`: never reaches the REPL.
      this.stopMessages.push(data);
      this.bleReset();
      return;
    }
    for (const byte of data) this.receiveByte(byte);
  }

  /** @internal Wi-Fi text frame. `"I"` interrupts the running program and stops XPP polling. */
  receiveText(text: string): void {
    this.textFrames.push(text);
    if (text !== "I" || !this.execution) return;
    this.execution.xppPolling = false;
    this.interruptExecution();
  }

  /** @internal Bluetooth `XPP.rx` write. */
  receiveXppRx(frame: Uint8Array): void {
    this.xppRxWrites.push(frame);
    if (this.execution?.xppPolling) this.xppReceived.push(...this.xppParser.pushXppOnly(frame));
  }

  private receiveByte(b: number): void {
    if (this.execution) return this.programInput(b);
    if (this.mode === "raw") return this.rawInput(b);
    return this.friendlyInput(b);
  }

  /** Input while code executes: interrupts, XPP frames, or stdin. */
  private programInput(b: number): void {
    const ex = this.execution as Execution;
    this.execInput.push(b);
    if (b === 0x03 && this.kind === "usb") {
      if (ex.kbdIntr) return this.interruptExecution();
      if (ex.xppPolling) {
        // puppet.py: a Ctrl-C outside a frame stops polling and turns Ctrl-C back on.
        ex.xppPolling = false;
        ex.kbdIntr = true;
        return;
      }
    }
    if (ex.xppPolling) {
      this.xppReceived.push(...this.xppParser.pushXppOnly(Uint8Array.of(b)));
      return;
    }
    this.stdin.push(b);
  }

  private rawInput(b: number): void {
    switch (b) {
      case 0x01: // Ctrl-A: banner again
        if (this.missBanners > 0) {
          this.missBanners--;
          return;
        }
        this.rawLine = [];
        this.out(RAW_BANNER);
        return;
      case 0x02: // Ctrl-B: back to the friendly REPL
        this.mode = "friendly";
        this.rawLine = [];
        this.out(FAKE_FRIENDLY_BANNER);
        return;
      case 0x03: // Ctrl-C: clears the line
        this.rawLine = [];
        return;
      case 0x04: {
        // Ctrl-D: execute (an empty line would soft-reset; ignored here)
        if (this.rawLine.length === 0) return;
        const code = utf8Decode(Uint8Array.from(this.rawLine));
        this.rawLine = [];
        void this.execute(code);
        return;
      }
      default:
        this.rawLine.push(b);
    }
  }

  private friendlyInput(b: number): void {
    switch (b) {
      case 0x01:
        if (this.missBanners > 0) {
          this.missBanners--;
          return;
        }
        this.mode = "raw";
        this.rawLine = [];
        this.out("\r\n" + RAW_BANNER);
        return;
      case 0x02:
        this.friendlyLine = "";
        this.out(FAKE_FRIENDLY_BANNER);
        return;
      case 0x03:
        this.friendlyLine = "";
        this.out("\r\n>>> ");
        return;
      case 0x0d: {
        const line = this.friendlyLine;
        this.friendlyLine = "";
        const result = line.trim() ? evalLine(line.trim()) : { stdout: "", stderr: "" };
        this.out("\r\n" + result.stdout + result.stderr + ">>> ");
        return;
      }
      case 0x0a:
        return;
      default:
        this.friendlyLine += String.fromCharCode(b);
        this.out(Uint8Array.of(b)); // echo
    }
  }

  // -------------------------------------------------------------------------
  // Output
  // -------------------------------------------------------------------------

  /**
   * Robot → client console bytes, delivered in order on later microtasks.
   * Bluetooth: 200-byte packets, each cut to `mtu - 3` bytes (bug B1).
   */
  private out(data: string | Uint8Array): void {
    let bytes = typeof data === "string" ? utf8Encode(data) : data;
    if (bytes.length === 0) return;
    if (this.kind === "bluetooth") {
      const packets: Uint8Array[] = [];
      for (let i = 0; i < bytes.length; i += 200) packets.push(bytes.subarray(i, i + 200).subarray(0, this.mtu - 3));
      bytes = Uint8Array.from(packets.flatMap((p) => [...p]));
    }
    const copy = bytes.slice();
    this.outChain = this.outChain.then(() => this.transport.deliver(copy));
  }

  /** Emits a lease notice (`ESC ] xrp;lease;<transport>;<client id> BEL`) into the console output (#131). */
  notice(transport: TransportKind, clientId: string): void {
    this.out(`\x1b]xrp;lease;${transport};${clientId}\x07`);
  }

  /** `SNIPPET_LEASE_CLAIM`: same results as XRP local's `Lease.claim`; a takeover writes a notice. */
  claimLease(clientId: string, transport: TransportKind, takeover: boolean): string {
    const reply = (r: string, t: TransportKind | null) => JSON.stringify({ r, t });
    if (!this.service) return reply("none", null);
    const holder = this.lease;
    if (holder && holder.clientId !== clientId && !takeover) return reply("busy", holder.transport);
    this.lease = { clientId, transport };
    if (!holder) return reply("granted", null);
    if (holder.clientId === clientId) return reply("replaced_same", null);
    this.notice(transport, clientId);
    return reply("taken_over", null);
  }

  /** Robot → client XPP frame: console stream (USB/Wi-Fi) or `XPP.tx` (Bluetooth). */
  private outXpp(msg: XppMessage): void {
    const frame = encodeXpp(msg);
    if (this.kind === "bluetooth") {
      this.outChain = this.outChain.then(() => this.transport.deliverXpp(frame));
    } else {
      this.out(frame);
    }
  }

  // -------------------------------------------------------------------------
  // Execution
  // -------------------------------------------------------------------------

  private interruptExecution(): void {
    const ex = this.execution;
    if (!ex) return;
    ex.interrupted = true;
    for (const wake of [...ex.wakers]) wake();
  }

  private abortExecution(): void {
    const ex = this.execution;
    if (!ex) return;
    ex.aborted = true;
    this.execution = null;
    for (const wake of [...ex.wakers]) wake();
  }

  /** The official Bluetooth stop: sets `isrunning`, resets the robot, link closes with `reset`. */
  private bleReset(): void {
    this.resetCount++;
    this.writeFile("/lib/ble/isrunning", Uint8Array.of(1));
    this.abortExecution();
    this.mode = "friendly";
    this.rawLine = [];
    this.friendlyLine = "";
    this.transport.drop({ code: "reset", message: "The robot was reset" });
  }

  /** Runs one raw-REPL code block: `OK`, stdout, `\x04`, stderr, `\x04>`. */
  private async execute(code: string): Promise<void> {
    for (const cb of [...this.execListeners]) cb(code);
    if (!this.transport.isOpen) return; // a listener dropped the link
    this.commands.push(code);
    const ex: Execution = { interrupted: false, aborted: false, kbdIntr: true, xppPolling: false, wakers: new Set() };
    this.execution = ex;
    this.out("OK");

    let stderr = "";
    const ctx = this.makeContext(code, ex);
    try {
      const result = await this.dispatch(code, ctx);
      if (typeof result === "string") ctx.write(result);
      else if (result) {
        if (result.stdout) ctx.write(result.stdout);
        stderr = result.stderr ?? "";
      }
    } catch (e) {
      if (e instanceof FakeAbort || ex.aborted) return;
      stderr = e instanceof FakeInterrupt ? fakeTraceback(KEYBOARD_INTERRUPT) : fakeTraceback("Exception: " + String(e));
    }
    if (ex.aborted) return;
    this.execution = null;
    this.out("\x04" + stderr + "\x04>");
  }

  private makeContext(code: string, ex: Execution): FakeExecContext {
    const parsed = parseSnippetCall(code);
    const guard = () => {
      if (ex.aborted) throw new FakeAbort();
    };
    return {
      robot: this,
      code,
      args: parsed ? parsed.args : null,
      print: (text: string) => {
        guard();
        this.out(text.replace(/\r?\n/g, "\r\n") + "\r\n");
      },
      write: (data: string | Uint8Array) => {
        guard();
        this.out(typeof data === "string" ? data.replace(/\r?\n/g, "\r\n") : data);
      },
      sleep: (ms: number) => {
        return new Promise<void>((resolve, reject) => {
          if (ex.aborted) return reject(new FakeAbort());
          if (ex.interrupted) return reject(new FakeInterrupt());
          const wake = () => {
            clearTimeout(timer);
            ex.wakers.delete(wake);
            reject(ex.aborted ? new FakeAbort() : new FakeInterrupt());
          };
          const timer = setTimeout(() => {
            ex.wakers.delete(wake);
            resolve();
          }, ms);
          ex.wakers.add(wake);
        });
      },
      get interrupted() {
        return ex.interrupted;
      },
      xppStart: (vars = []) => {
        guard();
        this.outXpp({ type: "program_start" });
        for (const v of vars) this.outXpp({ type: "var_def", ...v });
        ex.xppPolling = true;
        if (this.kind === "usb") ex.kbdIntr = false;
      },
      xppSend: (msg: XppMessage) => {
        guard();
        this.outXpp(msg);
      },
      xppEnd: () => {
        guard();
        this.outXpp({ type: "program_end" });
        ex.xppPolling = false;
        ex.kbdIntr = true;
      },
    };
  }

  /** Finds the handler for `code`: custom handlers, built-in snippets, then the tiny interpreter. */
  private async dispatch(code: string, ctx: FakeExecContext): Promise<FakeExecResult> {
    for (const h of this.handlers) {
      if (code.startsWith(h.prefix)) return h.fn(code, ctx);
    }
    if (code === SNIPPET_INFO) return this.snippetInfo();
    if (code === SNIPPET_RESET_BOT) {
      this.resetBotCount++;
      return;
    }
    if (code === SNIPPET_PREPARE_RUN) return; // the clean-up before loose source code
    if (code === SNIPPET_IDENTIFY) {
      this.identifyCount++;
      return;
    }
    const parsed = parseSnippetCall(code);
    if (parsed) {
      const builtin = BUILTIN_TEMPLATES.get(parsed.template);
      if (builtin) return builtin(this, parsed.args, ctx);
    }
    return evalCode(code);
  }

  // -------------------------------------------------------------------------
  // Built-in snippets
  // -------------------------------------------------------------------------

  /** `SNIPPET_INFO`: two compact JSON lines built from the fake's state and files. */
  private snippetInfo(): string {
    let config: Record<string, unknown> = {};
    try {
      const text = this.readText("/lib/xrpcode/config.json");
      const parsed = text ? JSON.parse(text) : {};
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) config = parsed;
    } catch {
      config = {};
    }
    const wifiCfg = config.wifi && typeof config.wifi === "object" ? (config.wifi as Record<string, unknown>) : {};
    const ssid = typeof wifiCfg.ssid === "string" && wifiCfg.ssid ? wifiCfg.ssid : null;
    const versionPy = this.readText("/lib/XRPLib/version.py");
    const lib = versionPy ? (/['"]([^'"]*)['"]/.exec(versionPy)?.[1] ?? null) : null;
    const svc = this.readText("/lib/xrpcode/VERSION")?.trim() || null;
    const line1 = JSON.stringify({
      id: this.id,
      name: typeof config.name === "string" ? config.name : null,
      model: this.model,
      fw: this.firmware,
    });
    const line2 = JSON.stringify({
      lib,
      svc,
      cfg: ssid !== null,
      ssid,
      conn: this.wifi.connected,
      ip: this.wifi.connected ? this.wifi.ip : null,
    });
    return line1 + "\r\n" + line2 + "\r\n";
  }

  /** @internal */
  fsListDir(path: string): FakeExecResult {
    const p = normPath(path);
    if (!this.dirs.has(p)) return { stderr: fakeTraceback(ENOENT) };
    const lines: string[] = [];
    for (const d of this.dirs) if (d !== "/" && parentOf(d) === p) lines.push(`${baseName(d)}\td\t0`);
    for (const [f, data] of this.files) if (parentOf(f) === p) lines.push(`${baseName(f)}\tf\t${data.length}`);
    return lines.map((l) => l + "\r\n").join("");
  }

  /** @internal */
  fsStat(path: string): FakeExecResult {
    const p = normPath(path);
    if (this.files.has(p)) return `${this.files.get(p)!.length}\r\n`;
    if (this.dirs.has(p)) return "0\r\n";
    return "-1\r\n";
  }

  /** @internal */
  fsReadChunk(path: string, offset: number, size: number): FakeExecResult {
    const data = this.files.get(normPath(path));
    if (!data) return { stderr: fakeTraceback(ENOENT) };
    return base64Encode(data.subarray(offset, offset + size)) + "\r\n";
  }

  /** @internal */
  fsWriteChunk(path: string, offset: number, b64: string): FakeExecResult {
    const p = normPath(path);
    const parent = parentOf(p);
    if (parent === null || !this.dirs.has(parent) || this.dirs.has(p)) return { stderr: fakeTraceback(ENOENT) };
    const bytes = base64Decode(b64);
    const old = offset === 0 ? new Uint8Array(0) : (this.files.get(p) ?? new Uint8Array(0));
    const next = new Uint8Array(old.length + bytes.length);
    next.set(old);
    next.set(bytes, old.length);
    this.files.set(p, next);
  }

  /** @internal Renames a file (replacing the target) or a directory with its contents. */
  fsRename(src: string, dst: string): FakeExecResult {
    const a = normPath(src);
    const b = normPath(dst);
    const parent = parentOf(b);
    if (parent === null || !this.dirs.has(parent)) return { stderr: fakeTraceback(ENOENT) };
    if (this.files.has(a)) {
      if (this.dirs.has(b)) return { stderr: fakeTraceback(EEXIST) };
      this.files.set(b, this.files.get(a)!);
      this.files.delete(a);
      return;
    }
    if (this.dirs.has(a) && a !== "/") {
      const move = (p: string) => b + p.slice(a.length);
      for (const d of [...this.dirs]) {
        if (d === a || d.startsWith(a + "/")) {
          this.dirs.delete(d);
          this.dirs.add(move(d));
        }
      }
      for (const [f, data] of [...this.files]) {
        if (f.startsWith(a + "/")) {
          this.files.delete(f);
          this.files.set(move(f), data);
        }
      }
      return;
    }
    return { stderr: fakeTraceback(ENOENT) };
  }

  /** @internal Removes a file or an empty directory. */
  fsRemove(path: string): FakeExecResult {
    const p = normPath(path);
    if (this.files.delete(p)) return;
    if (this.dirs.has(p) && p !== "/") {
      const hasChildren =
        [...this.dirs].some((d) => parentOf(d) === p) || [...this.files.keys()].some((f) => parentOf(f) === p);
      if (hasChildren) return { stderr: fakeTraceback(ENOTEMPTY) };
      this.dirs.delete(p);
      return;
    }
    return { stderr: fakeTraceback(ENOENT) };
  }

  /** @internal Creates a directory; an existing one is fine (the snippet ignores EEXIST). */
  fsMkdir(path: string): FakeExecResult {
    const p = normPath(path);
    if (this.dirs.has(p)) return;
    if (this.files.has(p)) return { stderr: fakeTraceback(EEXIST) };
    const parent = parentOf(p);
    if (parent === null || !this.dirs.has(parent)) return { stderr: fakeTraceback(ENOENT) };
    this.dirs.add(p);
  }

  /** @internal `snippetRun`: runs the registered program, then the reset-bot `finally`. */
  async runProgram(path: string, ctx: FakeExecContext): Promise<FakeExecResult> {
    const p = normPath(path);
    const program = this.programs.get(p);
    try {
      if (program) {
        await program(ctx);
        // A normal end of an XPP program sends PROGRAM_END (puppet.py does on exit).
        const ex = this.execution;
        if (ex?.xppPolling) ctx.xppEnd();
        return;
      }
      const source = this.readText(p);
      if (source === null) return { stderr: fakeTraceback(ENOENT, 'File "<stdin>", line 13, in _x') };
      return evalCode(source);
    } catch (e) {
      if (e instanceof FakeInterrupt) {
        return { stderr: fakeTraceback(KEYBOARD_INTERRUPT, `File "${p}", line 1, in <module>`) };
      }
      throw e;
    } finally {
      // The `finally` of snippetRun resets the motors, unless the robot itself reset.
      if (this.execution) this.resetBotCount++;
    }
  }
}

// ---------------------------------------------------------------------------
// Built-in snippet table (matched by template, see snippets.ts `snippetCall`)
// ---------------------------------------------------------------------------

type Builtin = (robot: FakeRobot, args: SnippetArg[], ctx: FakeExecContext) => FakeExecResult | Promise<FakeExecResult>;

/** Template (code before the call line) of a `snippetCall` snippet. */
function templateOf(code: string): string {
  const parsed = parseSnippetCall(code);
  if (!parsed) throw new Error("Not a snippetCall snippet");
  return parsed.template;
}

const s = (v: SnippetArg) => String(v);
const n = (v: SnippetArg) => Number(v);

const BUILTIN_TEMPLATES = new Map<string, Builtin>([
  [templateOf(snippetListDir("/")), (r, a) => r.fsListDir(s(a[0]))],
  [templateOf(snippetStat("/")), (r, a) => r.fsStat(s(a[0]))],
  [templateOf(snippetReadFileChunk("/", 0, 1)), (r, a) => r.fsReadChunk(s(a[0]), n(a[1]), n(a[2]))],
  [templateOf(snippetWriteFileChunk("/", 0, "")), (r, a) => r.fsWriteChunk(s(a[0]), n(a[1]), s(a[2]))],
  [templateOf(snippetRename("/", "/")), (r, a) => r.fsRename(s(a[0]), s(a[1]))],
  [templateOf(snippetRemove("/")), (r, a) => r.fsRemove(s(a[0]))],
  [templateOf(snippetMkdir("/")), (r, a) => r.fsMkdir(s(a[0]))],
  [templateOf(snippetRun("/")), (r, a, ctx) => r.runProgram(s(a[0]), ctx)],
  [
    templateOf(SNIPPET_LEASE_CLAIM("x", "usb", false)),
    (r, a) => r.claimLease(s(a[0]), s(a[1]) as TransportKind, n(a[2]) === 1),
  ],
  [
    templateOf(SNIPPET_LEASE_RELEASE("x")),
    (r, a) => {
      if (r.lease?.clientId === s(a[0])) r.lease = null;
    },
  ],
]);

// ---------------------------------------------------------------------------
// Tiny interpreter: print(<literal>) and raise Name('msg')
// ---------------------------------------------------------------------------

/** Evaluates a Python literal: int, float, quoted string, or `'s'*n`. `undefined` if unsupported. */
function evalLiteral(expr: string): string | undefined {
  const e = expr.trim();
  if (/^-?\d+$/.test(e)) return String(parseInt(e, 10));
  if (/^-?\d+\.\d+$/.test(e)) return String(parseFloat(e));
  const str = /^(['"])(.*)\1$/.exec(e);
  if (str) return str[2];
  const rep = /^(['"])(.*)\1\s*\*\s*(\d+)$/.exec(e);
  if (rep) return rep[2].repeat(parseInt(rep[3], 10));
  return undefined;
}

/** Evaluates one line; unsupported code gives a `NotImplementedError` traceback. */
function evalLine(line: string): { stdout: string; stderr: string } {
  const print = /^print\((.*)\)$/.exec(line);
  if (print) {
    const value = evalLiteral(print[1]);
    if (value !== undefined) return { stdout: value + "\r\n", stderr: "" };
  }
  const raise = /^raise\s+(\w+)\((?:(['"])(.*)\2)?\)$/.exec(line);
  if (raise) return { stdout: "", stderr: fakeTraceback(`${raise[1]}: ${raise[3] ?? ""}`) };
  if (/^(pass|import \w+)$/.test(line)) return { stdout: "", stderr: "" };
  return {
    stdout: "",
    stderr: fakeTraceback("NotImplementedError: FakeRobot has no handler for: " + line.slice(0, 80)),
  };
}

/** Evaluates code line by line, stopping at the first error. */
function evalCode(code: string): { stdout: string; stderr: string } {
  let stdout = "";
  for (const raw of code.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const r = evalLine(line);
    stdout += r.stdout;
    if (r.stderr) return { stdout, stderr: r.stderr };
  }
  return { stdout, stderr: "" };
}

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

/** `"/a/b/"` → `"/a/b"`; relative paths are taken from `/`. */
function normPath(path: string): string {
  let p = path.startsWith("/") ? path : "/" + path;
  p = p.replace(/\/+/g, "/");
  if (p.length > 1 && p.endsWith("/")) p = p.slice(0, -1);
  return p;
}

function parentOf(path: string): string | null {
  if (path === "/") return null;
  const i = path.lastIndexOf("/");
  return i <= 0 ? "/" : path.slice(0, i);
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** Default name helper re-exported for tests. */
export const fakeDefaultName = (robot: FakeRobot): string => defaultName(robot.shortId);
