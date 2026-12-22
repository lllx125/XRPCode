/**
 * Connection management in the local app: one entry per robot that merges what
 * Discovery sees on USB, Bluetooth and Wi-Fi, opens and switches links (one
 * active link per robot, priority usb > wifi > bluetooth, automatic upgrade,
 * downgrade on loss), and hands every other module one stable
 * `ManagedSession` per robot (see `specs/connection.md` →
 * "app/src/connection/manager.ts").
 */

import {
  ReplRobotSession,
  RobotBusyError,
  RobotMismatchError,
  RobotTimeoutError,
  SNIPPET_RESET_BOT,
  TRANSPORT_PRIORITY,
  TransportClosedError,
  WebSocketTransport,
  defaultName,
  shortIdFromId,
  summaryKey,
  utf8Decode,
  type CloseReason,
  type ConnectionState,
  type ControlInfo,
  type DirEntry,
  type ExecResult,
  type RobotInfo,
  type RobotSession,
  type RobotStatus,
  type RobotSummary,
  type Transport,
  type TransportKind,
  type XppMessage,
} from "@xrpcode/core";
import type { Peripheral } from "@stoprocent/noble";
import { HttpError } from "../errors.js";
import type { Discovery } from "./discovery.js";
import type { KnownRobot, KnownRobotStore } from "./store.js";
import { BleTransport } from "./transports/ble.js";
import { SerialTransport } from "./transports/serial.js";

/** Events sent to the website over `WS /api/connection/events` (same shapes as the website's `AppEvent`). */
export type AppEvent =
  | { type: "robots"; robots: RobotSummary[] }
  | { type: "state"; robotId: string; connection: RobotSummary["connection"] }
  | { type: "closed"; robotId: string; reason: CloseReason };

/** Calls wait at most this long for a running switch. */
const SWITCH_WAIT_MS = 15_000;
/** A failed automatic upgrade is retried at most once per minute per robot. */
const UPGRADE_RETRY_MS = 60_000;
/** Stop of an adopted program: like `ReplRobotSession.stop()`. */
const STOP_ATTEMPTS = 3;
const STOP_WAIT_MS = 300;
const STOP_TIMEOUT_MS = 3_000;
/** Wi-Fi probes that must fail in a row before a Wi-Fi link is declared lost. */
const WIFI_LOST_AFTER_FAILURES = 2;

/** Wait before the second try of a Wi-Fi open that the robot reset. */
const WIFI_REOPEN_MS = 300;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** USB and Wi-Fi can interrupt a program without resetting the robot. */
function interruptible(kind: TransportKind): boolean {
  return kind !== "bluetooth";
}

/** A tiny listener set whose `emit` survives throwing listeners. */
class Emitter<T> {
  private readonly cbs = new Set<(v: T) => void>();
  add(cb: (v: T) => void): () => void {
    this.cbs.add(cb);
    return () => {
      this.cbs.delete(cb);
    };
  }
  emit(v: T): void {
    for (const cb of [...this.cbs]) {
      try {
        cb(v);
      } catch {
        // One listener must not break the others.
      }
    }
  }
}

/** A promise with its resolve/reject exposed. */
interface Deferred<T> {
  promise: Promise<T>;
  resolve(v: T): void;
  reject(e: unknown): void;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// ---------------------------------------------------------------------------
// Adopted program: end detection
// ---------------------------------------------------------------------------

/**
 * Watches the console bytes of a new link for the raw-REPL end framing of a
 * program that was started over the previous link: `<stdout>\x04<stderr>\x04>`.
 * Stdout bytes are passed on as program output; `onEnd` gets the result.
 */
class RunEndDetector {
  private phase: "stdout" | "stderr" | "prompt" | "done" = "stdout";
  private readonly stdout: Uint8Array[] = [];
  private readonly stderr: number[] = [];

  constructor(
    private readonly onOutput: (data: Uint8Array) => void,
    private readonly onEnd: (r: ExecResult) => void,
  ) {}

  push(data: Uint8Array): void {
    const start = 0;
    for (let i = 0; i < data.length && this.phase !== "done"; i++) {
      const b = data[i];
      if (this.phase === "stdout") {
        if (b === 0x04) {
          if (i > start) this.emitStdout(data.subarray(start, i));
          this.phase = "stderr";
        }
      } else if (this.phase === "stderr") {
        if (b === 0x04) this.phase = "prompt";
        else this.stderr.push(b);
      } else if (this.phase === "prompt" && b === 0x3e /* ">" */) {
        this.phase = "done";
        const stderr = utf8Decode(new Uint8Array(this.stderr));
        // Like `run()`: a traceback is also shown in the console.
        if (stderr) this.onOutput(new Uint8Array(this.stderr));
        this.onEnd({ stdout: utf8Decode(concat(this.stdout)), stderr });
      }
    }
    if (this.phase === "stdout" && start < data.length) this.emitStdout(data.subarray(start));
  }

  private emitStdout(bytes: Uint8Array): void {
    const copy = bytes.slice();
    this.stdout.push(copy);
    this.onOutput(copy);
  }
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

// ---------------------------------------------------------------------------
// ManagedSession
// ---------------------------------------------------------------------------

/** What a `ManagedSession` needs from its manager. */
interface SessionHost {
  /** `info()` / `refreshInfo()` results update the known robot. */
  infoUpdated(robotId: string, info: RobotInfo): void;
  /** A program started or ended (summaries include `running`). */
  runningChanged(robotId: string): void;
  /** The lease state of the robot's session changed (#131). */
  controlChanged(robotId: string): void;
  disconnect(robotId: string): Promise<void>;
}

/** The program run in progress through this wrapper. */
interface ActiveRun {
  /** Output sink: the caller's `onOutput` plus `onRunOutput` listeners. */
  out: (data: Uint8Array) => void;
  /** Set when the program was adopted by a new link during a switch. */
  adopted: Deferred<ExecResult> | null;
}

/**
 * The stable `RobotSession` of one robot. Forwards every call to the current
 * inner `ReplRobotSession`; the manager replaces the inner session on a switch
 * without the callers noticing.
 */
export class ManagedSession implements RobotSession {
  /** The current link's controller lease state; `pending` while no link is attached (#131). */
  get control(): ControlInfo {
    return this.inner?.control ?? { state: "pending", holder: null, reason: null };
  }

  /** Fires on every change of `control`, including when a new link is attached. */
  onControl(cb: (c: ControlInfo) => void): () => void {
    return this.controlListeners.add(cb);
  }

  /** Claims the lease on the current link (`takeover` interrupts a running program, takes it from another device). */
  async claimControl(takeover = false): Promise<ControlInfo> {
    await this.waitSwitch();
    return this.current().claimControl(takeover);
  }

  readonly robotId: string;
  private readonly host: SessionHost;

  private inner: ReplRobotSession | null = null;
  private transport: Transport | null = null;
  /** Unsubscribes the listeners attached to the current inner session. */
  private detachInner: (() => void) | null = null;

  private readonly consoleListeners = new Emitter<Uint8Array>();
  private readonly runOutputListeners = new Emitter<Uint8Array>();
  private readonly xppListeners = new Emitter<XppMessage>();
  private readonly xppActiveListeners = new Emitter<boolean>();
  private readonly closeListeners = new Emitter<CloseReason>();
  private readonly controlListeners = new Emitter<ControlInfo>();

  /** Pending switch: new calls wait for it. */
  private switching: Deferred<void> | null = null;
  /** Forwarded calls that use the command queue and have not finished. */
  private inFlight = 0;
  private idleWaiters: (() => void)[] = [];

  private activeRun: ActiveRun | null = null;
  /** Console bytes go here instead of `onConsole` while an adopted program runs. */
  private adoptDetector: RunEndDetector | null = null;

  constructor(robotId: string, host: SessionHost) {
    this.robotId = robotId;
    this.host = host;
  }

  // -- state ---------------------------------------------------------------

  get transportKind(): TransportKind {
    if (!this.inner) throw new TransportClosedError();
    return this.inner.transportKind;
  }

  /** The transport kind of the current link, or `null` while not connected. */
  get currentKind(): TransportKind | null {
    return this.inner?.transportKind ?? null;
  }

  get running(): boolean {
    return this.activeRun !== null || (this.inner?.running ?? false);
  }

  get xppActive(): boolean {
    return this.inner?.xppActive ?? false;
  }

  get connected(): boolean {
    return this.inner !== null;
  }

  // -- manager side --------------------------------------------------------

  /**
   * Blocks new calls and waits until forwarded queue commands finished, so a
   * switch never happens in the middle of a command. Returns the release
   * function (call it when the switch is over).
   */
  async beginSwitch(): Promise<() => void> {
    const d = deferred<void>();
    // Chain behind an earlier switch, if any.
    const previous = this.switching;
    this.switching = d;
    if (previous) await previous.promise;
    while (this.inFlight > 0) await new Promise<void>((r) => this.idleWaiters.push(r));
    return () => {
      if (this.switching === d) this.switching = null;
      d.resolve();
    };
  }

  /** True when no forwarded command is in flight. */
  get idle(): boolean {
    return this.inFlight === 0;
  }

  /**
   * Makes `session` (over `transport`) the inner session. With `adopt`, the
   * program run through this wrapper keeps running on the robot and is
   * followed over the new link (see the spec: switching while running).
   */
  attach(session: ReplRobotSession, transport: Transport, adopt: boolean): void {
    // The program's XPP window was opened on the old link; carry it over (issue #44).
    const xppWasActive = adopt && (this.inner?.xppActive ?? false);
    this.detach();
    this.inner = session;
    this.transport = transport;
    if (adopt && this.activeRun) {
      const run = this.activeRun;
      run.adopted = deferred<ExecResult>();
      const done = run.adopted;
      this.adoptDetector = new RunEndDetector(run.out, (r) => {
        this.adoptDetector = null;
        // The adopted program ended: close the XPP window the new session took over.
        session.adoptXpp(false);
        done.resolve(r);
      });
    }
    const offs = [
      session.onConsole((d) => {
        if (this.adoptDetector) this.adoptDetector.push(d);
        else this.consoleListeners.emit(d);
      }),
      session.onXpp((m) => this.xppListeners.emit(m)),
      session.onXppActive((a) => this.xppActiveListeners.emit(a)),
      session.onControl((c) => {
        this.controlListeners.emit(c);
        this.host.controlChanged(this.robotId);
      }),
    ];
    this.detachInner = () => offs.forEach((off) => off());
    // After the listeners, so the Control Panel hears the window open again on the new link.
    if (xppWasActive && this.adoptDetector) session.adoptXpp(true);
    // The new link has its own lease state (starts `pending`).
    this.controlListeners.emit(session.control);
  }

  /** Drops the inner session (it is closed by the manager). */
  detach(): void {
    this.detachInner?.();
    this.detachInner = null;
    this.inner = null;
    this.transport = null;
  }

  /** The managed connection ended (disconnect, or loss with no fallback). */
  ended(reason: CloseReason): void {
    this.detach();
    if (this.adoptDetector && this.activeRun?.adopted) {
      this.activeRun.adopted.reject(new TransportClosedError(reason));
    }
    this.adoptDetector = null;
    this.closeListeners.emit(reason);
  }

  // -- forwarding ----------------------------------------------------------

  /** Waits for a running switch (at most 15 s). */
  private async waitSwitch(): Promise<void> {
    const deadline = Date.now() + SWITCH_WAIT_MS;
    while (this.switching) {
      const left = deadline - Date.now();
      if (left <= 0) throw new RobotTimeoutError("Timed out waiting for the connection switch");
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([this.switching.promise, new Promise((r) => (timer = setTimeout(r, left)))]);
      clearTimeout(timer);
    }
  }

  private current(): ReplRobotSession {
    if (!this.inner) throw new TransportClosedError({ code: "error", message: "The robot is not connected" });
    return this.inner;
  }

  /**
   * Forwards one call. `command` calls use the robot's command queue: they are
   * counted (a switch waits for them) and refused while an adopted program
   * runs (the new inner session does not know about it).
   */
  private async call<T>(fn: (s: ReplRobotSession) => Promise<T>, command = true): Promise<T> {
    await this.waitSwitch();
    const inner = this.current();
    if (!command) return fn(inner);
    if (this.activeRun?.adopted) throw new RobotBusyError("A program is running");
    this.inFlight++;
    try {
      return await fn(inner);
    } finally {
      this.inFlight--;
      if (this.inFlight === 0) {
        const waiters = this.idleWaiters;
        this.idleWaiters = [];
        waiters.forEach((w) => w());
      }
    }
  }

  async info(): Promise<RobotInfo> {
    const info = await this.call((s) => s.info());
    this.host.infoUpdated(this.robotId, info);
    return info;
  }

  async refreshInfo(): Promise<RobotInfo> {
    const info = await this.call((s) => s.refreshInfo());
    this.host.infoUpdated(this.robotId, info);
    return info;
  }

  exec(code: string, timeoutMs?: number): Promise<ExecResult> {
    return this.call((s) => s.exec(code, timeoutMs));
  }

  /**
   * Runs a program. Output goes to `onOutput` and to `onRunOutput` listeners.
   * If the link is switched while it runs (USB ↔ Wi-Fi), the program is
   * followed over the new link and this resolves when it ends there.
   * `source`: code to run instead of the file (see `RobotSession.run`).
   */
  async run(path: string, onOutput: (data: Uint8Array) => void, source?: string): Promise<ExecResult> {
    await this.waitSwitch();
    const inner = this.current();
    if (this.running) throw new RobotBusyError("A program is running");
    const run: ActiveRun = {
      out: (d) => {
        try {
          onOutput(d);
        } finally {
          this.runOutputListeners.emit(d);
        }
      },
      adopted: null,
    };
    this.activeRun = run;
    this.host.runningChanged(this.robotId);
    try {
      try {
        return await inner.run(path, run.out, source);
      } catch (e) {
        // The old link was closed by a switch: follow the program on the new one.
        if (run.adopted) {
          const result = await run.adopted.promise;
          // `snippetRun` resets the motors when it ends; loose source code does not.
          if (source !== undefined) await this.call((s) => s.exec(SNIPPET_RESET_BOT));
          return result;
        }
        throw e;
      }
    } finally {
      if (this.activeRun === run) this.activeRun = null;
      this.host.runningChanged(this.robotId);
    }
  }

  async stop(): Promise<void> {
    await this.waitSwitch();
    const inner = this.current();
    const adopted = this.activeRun?.adopted;
    if (!adopted) return inner.stop();
    // An adopted program: the inner session does not know it runs, so
    // interrupt through the transport like `ReplRobotSession.stop()` does.
    let ended = false;
    void adopted.promise.then(
      () => (ended = true),
      () => (ended = true),
    );
    const started = Date.now();
    for (let attempt = 0; attempt < STOP_ATTEMPTS && !ended; attempt++) {
      await this.transport?.interrupt();
      const until = Date.now() + STOP_WAIT_MS;
      while (!ended && Date.now() < until) await sleep(10);
    }
    while (!ended && Date.now() - started < STOP_TIMEOUT_MS) await sleep(10);
    if (!ended) throw new RobotTimeoutError("The program did not stop");
    // Let `run()` clean up, then reset the motors (Ctrl-C leaves them running).
    await sleep(0);
    await this.call((s) => s.exec(SNIPPET_RESET_BOT));
  }

  listDir(path: string): Promise<DirEntry[]> {
    return this.call((s) => s.listDir(path));
  }

  readFile(path: string, onProgress?: (done: number, total: number) => void): Promise<Uint8Array> {
    return this.call((s) => s.readFile(path, onProgress));
  }

  writeFile(path: string, data: Uint8Array, onProgress?: (done: number, total: number) => void): Promise<void> {
    return this.call((s) => s.writeFile(path, data, onProgress));
  }

  rename(src: string, dst: string): Promise<void> {
    return this.call((s) => s.rename(src, dst));
  }

  remove(path: string): Promise<void> {
    return this.call((s) => s.remove(path));
  }

  mkdir(path: string): Promise<void> {
    return this.call((s) => s.mkdir(path));
  }

  consoleWrite(data: Uint8Array): Promise<void> {
    return this.call((s) => s.consoleWrite(data), false);
  }

  /** Wi-Fi identify works while a program runs; USB/Bluetooth use the command queue. */
  async identify(): Promise<void> {
    await this.waitSwitch();
    const wifi = this.current().transportKind === "wifi";
    return this.call((s) => s.identify(), !wifi);
  }

  sendXpp(msg: XppMessage): Promise<void> {
    return this.call((s) => s.sendXpp(msg), false);
  }

  onConsole(cb: (data: Uint8Array) => void): () => void {
    return this.consoleListeners.add(cb);
  }

  /** Output of every `run()` through this session, whoever started it (app only). */
  onRunOutput(cb: (data: Uint8Array) => void): () => void {
    return this.runOutputListeners.add(cb);
  }

  onXpp(cb: (msg: XppMessage) => void): () => void {
    return this.xppListeners.add(cb);
  }

  onXppActive(cb: (active: boolean) => void): () => void {
    return this.xppActiveListeners.add(cb);
  }

  /** Fires when the managed connection ends, never for a switch. */
  onClose(cb: (reason: CloseReason) => void): () => void {
    return this.closeListeners.add(cb);
  }

  close(): Promise<void> {
    return this.host.disconnect(this.robotId);
  }
}

// ---------------------------------------------------------------------------
// ConnectionManager
// ---------------------------------------------------------------------------

/** One open link to a robot. */
interface Link {
  kind: TransportKind;
  transport: Transport;
  session: ReplRobotSession;
  /** Port path, Bluetooth device name, or IP (the summary `detail`). */
  detail: string;
  /** Bluetooth address, for the known-robots file. */
  bleAddress: string | null;
  /** Unsubscribes the manager's close handler. */
  offClose: () => void;
}

/** Per-robot state. */
interface RobotEntry {
  id: string;
  managed: ManagedSession;
  link: Link | null;
  state: ConnectionState;
  /** The current transport was chosen by the user (`switch`): no automatic upgrade. */
  pinned: boolean;
  /** Kind being connected while `state` is `connecting` (for the summary). */
  pendingKind: TransportKind | null;
  /** `Date.now()` of the last failed automatic upgrade. */
  lastUpgradeFail: number;
  upgrading: boolean;
  /** Tail of the per-robot operation queue. */
  lock: Promise<void>;
  /** Last identity known for this robot (when the store has none yet). */
  name: string | null;
  model: string | null;
}

/** Where to reach a robot over one transport (from the discovery snapshot). */
type Target =
  | { kind: "usb"; detail: string; path: string; robotId: string | null }
  | { kind: "bluetooth"; detail: string; peripheral: Peripheral; address: string; rssi: number }
  | { kind: "wifi"; detail: string; ip: string; status: RobotStatus };

/** Summaries plus the targets behind each available transport, keyed by summary key. */
interface View {
  summaries: RobotSummary[];
  targets: Map<string, Partial<Record<TransportKind, Target>>>;
}

export class ConnectionManager implements SessionHost {
  readonly discovery: Discovery;
  private readonly store: KnownRobotStore;
  private readonly clientId: string;

  private readonly entries = new Map<string, RobotEntry>();
  private readonly events = new Emitter<AppEvent>();
  private readonly sessionListeners = new Emitter<{ robotId: string; session: ManagedSession }>();
  /** JSON of the last `robots` event, to send it only on changes. */
  private lastRobotsJson = "";

  constructor(store: KnownRobotStore, discovery: Discovery, clientId: string) {
    this.store = store;
    this.discovery = discovery;
    this.clientId = clientId;
    discovery.subscribe(() => this.handleDiscoveryChange());
    // Known robots appear in summaries once the store is read.
    void store
      .load()
      .then(() => this.emitRobots())
      .catch(() => undefined);
  }

  // -------------------------------------------------------------------------
  // Listing
  // -------------------------------------------------------------------------

  summaries(): RobotSummary[] {
    return this.view().summaries;
  }

  /** Merges the store, the discovery snapshot and the open links. */
  private view(): View {
    const byKey = new Map<string, RobotSummary>();
    const targets = new Map<string, Partial<Record<TransportKind, Target>>>();
    const known = this.store.all();

    /** The summary of a robot id, created from the store (or the entry) on first use. */
    const ensure = (id: string): RobotSummary => {
      let s = byKey.get(id);
      if (s) return s;
      const k = this.store.get(id);
      const e = this.entries.get(id);
      s = {
        id,
        shortId: k?.shortId ?? shortIdFromId(id),
        name: k?.name ?? e?.name ?? null,
        model: k?.model ?? e?.model ?? null,
        transports: {},
        best: null,
        connection: null,
        running: null,
        control: null, // set from the open link below
        lastSeen: k?.lastSeen ?? null,
        lastTransport: k?.lastTransport ?? null,
      };
      byKey.set(id, s);
      return s;
    };
    const setTarget = (key: string, t: Target) => {
      const m = targets.get(key) ?? {};
      m[t.kind] = t as never;
      targets.set(key, m);
    };
    const unidentified = (shortId: string | null): RobotSummary => ({
      id: null,
      shortId,
      name: null,
      model: null,
      control: null,
      transports: {},
      best: null,
      connection: null,
      running: null,
      lastSeen: null,
    });

    for (const k of known) ensure(k.id);
    const snap = this.discovery.snapshot();

    // USB: identified ports merge by id; others are listed by port.
    for (const seen of snap.usb) {
      // A port without a usable serial number is known once we connected to it (#169).
      const u = { ...seen, robotId: seen.robotId ?? this.idByPort.get(seen.path) ?? null };
      const s = u.robotId ? ensure(u.robotId) : unidentified(null);
      s.transports.usb = { available: true, detail: u.path };
      if (!u.robotId) byKey.set(summaryKey(s), s);
      setTarget(summaryKey(s), { kind: "usb", detail: u.path, path: u.path, robotId: u.robotId });
    }

    // Bluetooth: by stored address, else by short id when exactly one known robot has it.
    for (const b of snap.ble) {
      const byAddress = known.find((k) => k.bleAddress === b.address);
      const sameShort = known.filter((k) => k.shortId === b.shortId);
      const robot = byAddress ?? (sameShort.length === 1 ? sameShort[0] : null);
      let s: RobotSummary;
      if (robot) {
        s = ensure(robot.id);
      } else {
        s = unidentified(b.shortId);
        s.transports.bluetooth = { available: true, detail: b.name };
        const key = summaryKey(s);
        // Two unknown devices with one name: keep the stronger signal.
        const other = targets.get(key)?.bluetooth;
        if (byKey.has(key) && other?.kind === "bluetooth" && other.rssi >= b.rssi) continue;
        byKey.set(key, s);
      }
      s.transports.bluetooth = { available: true, detail: b.name };
      setTarget(summaryKey(s), {
        kind: "bluetooth",
        detail: b.name,
        peripheral: b.peripheral,
        address: b.address,
        rssi: b.rssi,
      });
    }

    // Wi-Fi: by id; the live status wins for name and running.
    for (const [id, w] of snap.wifi) {
      const s = ensure(id);
      s.transports.wifi = { available: true, detail: w.ip };
      s.name = w.status.name || s.name;
      s.model = s.model ?? w.status.model;
      s.running = w.status.running;
      setTarget(id, { kind: "wifi", detail: w.ip, ip: w.ip, status: w.status });
    }

    // Open links: the connected transport is always available.
    for (const e of this.entries.values()) {
      if (!e.link && e.state === "disconnected") continue;
      const s = ensure(e.id);
      const kind = e.link?.kind ?? e.pendingKind;
      if (kind) s.connection = { transport: kind, pinned: e.pinned, state: e.state };
      if (e.link) {
        s.transports[e.link.kind] = { available: true, detail: e.link.detail };
        s.running = e.managed.running;
        s.control = e.managed.control;
      }
    }

    const summaries = [...byKey.values()];
    for (const s of summaries) {
      s.best = TRANSPORT_PRIORITY.find((k) => s.transports[k]?.available) ?? null;
    }
    return { summaries, targets };
  }

  session(robotId: string): ManagedSession | null {
    const e = this.entries.get(robotId);
    return e?.link ? e.managed : null;
  }

  /**
   * The robot's `ManagedSession` even while it is disconnected (`null` if the
   * robot was never connected). The console socket stays attached to it
   * across reconnects.
   */
  managedSession(robotId: string): ManagedSession | null {
    return this.entries.get(robotId)?.managed ?? null;
  }

  addListener(cb: (e: AppEvent) => void): () => void {
    return this.events.add(cb);
  }

  /** Fires once per robot, when its `ManagedSession` is created (first connection). */
  onSession(cb: (robotId: string, session: ManagedSession) => void): () => void {
    return this.sessionListeners.add(({ robotId, session }) => cb(robotId, session));
  }

  // -------------------------------------------------------------------------
  // Connect / disconnect / switch
  // -------------------------------------------------------------------------

  async connect(key: string, opts: { transport?: TransportKind; takeover?: boolean } = {}): Promise<ManagedSession> {
    await this.store.load();
    const view = this.view();
    const summary = view.summaries.find((s) => summaryKey(s) === key);
    if (!summary) throw new HttpError(404, "unknown_robot", `Unknown robot: ${key}`);
    const kind = opts.transport ?? summary.best;
    if (!kind || !summary.transports[kind]?.available) {
      throw new HttpError(409, "transport_unavailable", `The robot is not available over ${kind ?? "any transport"}`);
    }

    if (summary.id) {
      const id = summary.id;
      return this.withLock(id, async () => {
        const entry = this.entry(id);
        if (entry.link?.kind === kind) {
          // Already connected read-only: Take over claims the lease on the open link (#131).
          if (opts.takeover && entry.managed.control.state === "read_only") {
            await entry.managed.claimControl(true);
            this.emitRobots();
          }
          return entry.managed;
        }
        await this.replaceLink(entry, kind, { takeover: opts.takeover });
        return entry.managed;
      });
    }

    // Unidentified USB port or Bluetooth device: open it to learn the id.
    const target = view.targets.get(key)?.[kind];
    if (!target) throw new HttpError(409, "transport_unavailable", `The robot is not available over ${kind}`);
    const { link, info } = await this.openLink(target, { takeover: opts.takeover });
    const id = info!.id;
    return this.withLock(id, async () => {
      const entry = this.entry(id);
      if (entry.link?.kind === kind) {
        // Already connected over this kind (e.g. a parallel request): keep the existing link.
        await link.session.close().catch(() => undefined);
        return entry.managed;
      }
      const release = await entry.managed.beginSwitch();
      try {
        await this.installLink(entry, link, info, false);
      } finally {
        release();
      }
      return entry.managed;
    });
  }

  async disconnect(robotId: string): Promise<void> {
    if (!this.entries.has(robotId)) return;
    await this.withLock(robotId, async () => {
      const entry = this.entries.get(robotId);
      if (!entry) return;
      entry.pinned = false;
      const link = entry.link;
      if (!link) return;
      link.offClose();
      entry.link = null;
      await link.session.close().catch(() => undefined);
      this.ended(entry, { code: "user", message: "Disconnected" });
    });
  }

  /**
   * Takes the controller lease of a connected robot (#131), over any transport.
   * A Wi-Fi link reconnects with `takeover: true` (the robot then closes the other socket).
   */
  async takeOver(robotId: string): Promise<ControlInfo> {
    return this.withLock(robotId, async () => {
      const entry = this.entries.get(robotId);
      if (!entry?.link) throw new HttpError(404, "not_connected", "The robot is not connected");
      if (entry.link.kind === "wifi") {
        await this.replaceLink(entry, "wifi", { takeover: true });
      } else {
        await entry.managed.claimControl(true);
      }
      this.emitRobots();
      return entry.managed.control;
    });
  }

  /** Pins `transport` and switches to it; `null` unpins (automatic again). */
  async switch(robotId: string, transport: TransportKind | null): Promise<RobotSummary> {
    await this.store.load();
    if (!this.summaries().some((x) => x.id === robotId)) {
      throw new HttpError(404, "unknown_robot", `Unknown robot: ${robotId}`);
    }
    if (transport === null) {
      const entry = this.entries.get(robotId);
      if (entry) {
        entry.pinned = false;
        this.emitState(entry);
        this.autoUpgrade();
      }
    } else {
      await this.withLock(robotId, async () => {
        const entry = this.entry(robotId);
        if (entry.link?.kind !== transport) {
          const from = entry.link?.kind;
          // A switch that involves Bluetooth would stop (reset) a running program.
          if (entry.managed.running && from && !(interruptible(from) && interruptible(transport))) {
            throw new RobotBusyError("A program is running");
          }
          await this.replaceLink(entry, transport, {});
        }
        entry.pinned = true;
        this.emitState(entry);
      });
    }
    const s = this.summaries().find((x) => x.id === robotId);
    if (!s) throw new HttpError(404, "unknown_robot", `Unknown robot: ${robotId}`);
    return s;
  }

  // -------------------------------------------------------------------------
  // Link handling
  // -------------------------------------------------------------------------

  /** Returns the entry of a robot, creating it (and its ManagedSession) on first use. */
  private entry(id: string): RobotEntry {
    let e = this.entries.get(id);
    if (!e) {
      e = {
        id,
        managed: new ManagedSession(id, this),
        link: null,
        state: "disconnected",
        pinned: false,
        pendingKind: null,
        lastUpgradeFail: 0,
        upgrading: false,
        lock: Promise.resolve(),
        name: null,
        model: null,
      };
      this.entries.set(id, e);
    }
    return e;
  }

  /** Runs `fn` after every earlier operation on the same robot. */
  private withLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const e = this.entry(id);
    const result = e.lock.then(fn);
    e.lock = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  /** The target of `kind` for robot `id` in the current snapshot. */
  private targetFor(id: string, kind: TransportKind): Target {
    const t = this.view().targets.get(id)?.[kind];
    if (!t) throw new HttpError(409, "transport_unavailable", `The robot is not available over ${kind}`);
    return t;
  }

  /**
   * Opens a transport and a session to `target`, and verifies the robot:
   *  - USB/Bluetooth: `info()` (also checks `expectedId`), unless `skipInfo`
   *    (a switch while a program runs: USB is identified by its serial number);
   *  - Wi-Fi: the status reply is the identity (no `info()` until needed).
   * On failure the transport is closed again.
   */
  private async openLink(
    target: Target,
    opts: { expectedId?: string; takeover?: boolean; skipInfo?: boolean },
  ): Promise<{ link: Link; info: RobotInfo | null }> {
    let transport: Transport;
    let bleAddress: string | null = null;
    if (target.kind === "usb") {
      if (opts.skipInfo && (!target.robotId || target.robotId !== opts.expectedId)) {
        throw new RobotMismatchError("The USB port does not identify this robot");
      }
      transport = new SerialTransport(target.path);
    } else if (target.kind === "bluetooth") {
      transport = new BleTransport(target.peripheral);
      bleAddress = target.address;
    } else {
      if (opts.expectedId && target.status.id !== opts.expectedId) {
        throw new RobotMismatchError("Another robot answered at this address");
      }
      transport = new WebSocketTransport({ host: target.ip, clientId: this.clientId, takeover: opts.takeover });
    }

    // Do not scan while a Bluetooth connection is being opened.
    const ble = target.kind === "bluetooth";
    if (ble) this.discovery.pauseBle(true);
    try {
      try {
        await transport.open();
      } catch (e) {
        // The robot often resets a console socket that is reopened quickly: try once more.
        if (target.kind !== "wifi" || !(e instanceof TransportClosedError)) throw e;
        await sleep(WIFI_REOPEN_MS);
        await transport.open();
      }
    } finally {
      if (ble) this.discovery.pauseBle(false);
    }

    const session = new ReplRobotSession(transport, { expectedId: opts.expectedId, clientId: this.clientId });
    let info: RobotInfo | null = null;
    try {
      if (target.kind !== "wifi" && !opts.skipInfo) {
        // Claim the controller lease before talking to the robot (#131). Skipped for an adopted
        // program (`skipInfo`): this app already holds the lease and the program is running.
        const control = await session.claimControl(opts.takeover === true);
        const knownId = opts.expectedId ?? (target.kind === "usb" ? target.robotId : null);
        if (control.state === "read_only" && control.reason === "running") {
          // Cannot ask a running robot who it is: only a robot we already know may stay read-only.
          if (!knownId) throw new RobotBusyError("A program is running on the robot");
        } else {
          info = await session.info();
          if (target.kind === "usb") this.idByPort.set(target.path, info.id);
        }
      }
    } catch (e) {
      // Another robot is on this port now: list it as unidentified again.
      if (target.kind === "usb" && e instanceof RobotMismatchError) this.idByPort.delete(target.path);
      await session.close().catch(() => undefined);
      throw e;
    }
    const link: Link = {
      kind: target.kind,
      transport,
      session,
      detail: target.detail,
      bleAddress,
      offClose: () => undefined,
    };
    return { link, info };
  }

  /**
   * Opens `kind` for a robot and makes it the robot's link; an old link on
   * another transport is closed only after the new one is verified.
   * Must run inside the robot's lock.
   */
  private async replaceLink(entry: RobotEntry, kind: TransportKind, opts: { takeover?: boolean }): Promise<void> {
    const old = entry.link;
    const release = await entry.managed.beginSwitch();
    entry.state = old ? "switching" : "connecting";
    entry.pendingKind = kind;
    this.emitState(entry);
    try {
      // A running program may move between USB and Wi-Fi only (adopted, not interrupted).
      const adopt = !!old && entry.managed.running;
      if (adopt && !(interruptible(old!.kind) && interruptible(kind))) {
        throw new RobotBusyError("A program is running");
      }
      const target = this.targetFor(entry.id, kind);
      const { link, info } = await this.openLink(target, {
        expectedId: entry.id,
        takeover: opts.takeover,
        skipInfo: adopt,
      });
      await this.installLink(entry, link, info, adopt);
    } catch (e) {
      // Back to the old link if it is still there (a loss meanwhile is handled by the downgrade).
      entry.state = entry.link ? "connected" : "disconnected";
      entry.pendingKind = null;
      this.emitState(entry);
      this.emitRobots();
      throw e;
    } finally {
      release();
    }
  }

  /** Makes a verified link the robot's current link and closes the previous one. */
  private async installLink(entry: RobotEntry, link: Link, info: RobotInfo | null, adopt: boolean): Promise<void> {
    const old = entry.link;
    const first = !this.hasHadSession.has(entry.id);
    if (old) old.offClose();
    entry.link = link;
    link.offClose = link.session.onClose((reason) => this.handleLinkClose(entry, link, reason));
    entry.managed.attach(link.session, link.transport, adopt);
    // One active link: close the old one now that the new one works.
    if (old) await old.session.close().catch(() => undefined);
    entry.state = "connected";
    entry.pendingKind = null;
    await this.remember(entry, link, info);
    if (first) {
      this.hasHadSession.add(entry.id);
      this.sessionListeners.emit({ robotId: entry.id, session: entry.managed });
    }
    this.emitState(entry);
    this.emitRobots();
  }

  /** Robot ids learned by connecting to a USB port, until the port disappears (#169). */
  private readonly idByPort = new Map<string, string>();

  /** Robots whose `onSession` already fired. */
  private readonly hasHadSession = new Set<string>();

  /** Stores the known robot after a connection. */
  private async remember(entry: RobotEntry, link: Link, info: RobotInfo | null): Promise<void> {
    const prev = this.store.get(entry.id);
    const wifiTarget = link.kind === "wifi" ? (this.view().targets.get(entry.id)?.wifi as Target | undefined) : undefined;
    const status = wifiTarget?.kind === "wifi" ? wifiTarget.status : null;
    const shortId = shortIdFromId(entry.id);
    entry.name = info?.name ?? status?.name ?? entry.name;
    entry.model = info?.model ?? status?.model ?? entry.model;
    const robot: KnownRobot = {
      id: entry.id,
      shortId,
      name: entry.name ?? prev?.name ?? defaultName(shortId),
      model: entry.model ?? prev?.model ?? "",
      lastIp:
        link.kind === "wifi"
          ? link.detail
          : info?.wifi.connected && info.wifi.ip
            ? info.wifi.ip
            : (prev?.lastIp ?? null),
      lastTransport: link.kind,
      lastSeen: Date.now(),
      bleAddress: link.bleAddress ?? prev?.bleAddress ?? null,
    };
    await this.store.upsert(robot).catch(() => undefined);
  }

  /** SessionHost: `info()` results update the known robot (name, model, IP). */
  infoUpdated(robotId: string, info: RobotInfo): void {
    const entry = this.entries.get(robotId);
    if (!entry) return;
    entry.name = info.name;
    entry.model = info.model;
    const prev = this.store.get(robotId);
    if (!prev) return;
    const lastIp = info.wifi.connected && info.wifi.ip ? info.wifi.ip : prev.lastIp;
    if (prev.name === info.name && prev.model === info.model && prev.lastIp === lastIp) return;
    void this.store
      .upsert({ ...prev, name: info.name, model: info.model, lastIp })
      .then(() => this.emitRobots())
      .catch(() => undefined);
  }

  /** SessionHost: the lease state of a session changed (#131). */
  controlChanged(_robotId: string): void {
    this.emitRobots();
  }

  /** SessionHost: a program started or ended. */
  runningChanged(_robotId: string): void {
    this.emitRobots();
    // An upgrade held back by a running program may be possible now.
    this.autoUpgrade();
  }

  /** The inner session of a link closed without us closing it. */
  private handleLinkClose(entry: RobotEntry, link: Link, reason: CloseReason): void {
    if (entry.link !== link) return;
    link.offClose();
    entry.link = null;
    entry.managed.detach();
    if (reason.code !== "device_lost") {
      this.ended(entry, reason);
      return;
    }
    // Downgrade on loss: try the other available transports in priority order.
    entry.state = "switching";
    entry.pinned = false;
    this.emitState(entry);
    void this.withLock(entry.id, async () => {
      const release = await entry.managed.beginSwitch();
      try {
        const targets = this.view().targets.get(entry.id) ?? {};
        for (const kind of TRANSPORT_PRIORITY) {
          // The lost transport may still be listed until the next discovery poll.
          const t = targets[kind];
          if (!t || kind === link.kind) continue;
          try {
            const { link: next, info } = await this.openLink(t, { expectedId: entry.id });
            await this.installLink(entry, next, info, false);
            return;
          } catch {
            // Try the next transport.
          }
        }
        this.ended(entry, reason);
      } finally {
        release();
      }
    });
  }

  /** The robot's connection is over: state `disconnected`, `closed` event. */
  private ended(entry: RobotEntry, reason: CloseReason): void {
    entry.link = null;
    entry.state = "disconnected";
    entry.pendingKind = null;
    entry.pinned = false;
    entry.managed.ended(reason);
    this.emitState(entry);
    this.events.emit({ type: "closed", robotId: entry.id, reason });
    this.emitRobots();
  }

  // -------------------------------------------------------------------------
  // Discovery changes: lost Wi-Fi, automatic upgrade, events
  // -------------------------------------------------------------------------

  private handleDiscoveryChange(): void {
    const snap = this.discovery.snapshot();
    // An unplugged port may come back with another robot on it.
    const ports = new Set(snap.usb.map((u) => u.path));
    for (const path of this.idByPort.keys()) if (!ports.has(path)) this.idByPort.delete(path);
    for (const e of this.entries.values()) {
      if (e.link?.kind !== "wifi") continue;
      if ((snap.wifiFailures.get(e.id) ?? 0) >= WIFI_LOST_AFTER_FAILURES) {
        const t = e.link.transport as Transport & { markLost?: () => void };
        t.markLost?.();
      }
    }
    this.autoUpgrade();
    this.emitRobots();
  }

  /** For each connected, unpinned robot, switch to a better transport if one appeared. */
  private autoUpgrade(): void {
    const view = this.view();
    for (const e of this.entries.values()) {
      const better = this.upgradeTarget(e, view);
      if (!better) continue;
      e.upgrading = true;
      void this.withLock(e.id, async () => {
        // Conditions may have changed while waiting for the lock.
        if (this.upgradeTarget(e, this.view(), true) !== better) return;
        await this.replaceLink(e, better, {});
      })
        .catch(() => {
          e.lastUpgradeFail = Date.now();
        })
        .finally(() => {
          e.upgrading = false;
        });
    }
  }

  /** The transport an automatic upgrade would switch to, or `null`. */
  private upgradeTarget(e: RobotEntry, view: View, insideLock = false): TransportKind | null {
    if (!e.link || e.state !== "connected" || e.pinned) return null;
    if (e.upgrading && !insideLock) return null;
    if (Date.now() - e.lastUpgradeFail < UPGRADE_RETRY_MS) return null;
    const summary = view.summaries.find((s) => s.id === e.id);
    if (!summary) return null;
    const current = e.link.kind;
    const better = TRANSPORT_PRIORITY.slice(0, TRANSPORT_PRIORITY.indexOf(current)).find(
      (k) => summary.transports[k]?.available && view.targets.get(e.id)?.[k],
    );
    if (!better) return null;
    // While a program runs, only USB ↔ Wi-Fi (a Bluetooth stop would reset the robot).
    if (e.managed.running && !(interruptible(current) && interruptible(better))) return null;
    return better;
  }

  private emitState(entry: RobotEntry): void {
    const kind = entry.link?.kind ?? entry.pendingKind;
    const connection =
      entry.state === "disconnected" || !kind ? null : { transport: kind, pinned: entry.pinned, state: entry.state };
    this.events.emit({ type: "state", robotId: entry.id, connection });
    this.emitRobots();
  }

  /** Sends a `robots` event when the summaries changed. */
  private emitRobots(): void {
    const robots = this.summaries();
    const json = JSON.stringify(robots);
    if (json === this.lastRobotsJson) return;
    this.lastRobotsJson = json;
    this.events.emit({ type: "robots", robots });
  }
}
