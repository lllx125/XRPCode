/**
 * Browser-only connection management, used when the local app is not
 * available (see `specs/connection.md` -> "manager.ts").
 *
 * It keeps one `RobotSession` per robot id, lists the robots the browser may
 * use (granted USB ports and Bluetooth devices, the robot that serves this
 * page, remembered robots) and enforces the one-active-link rule.
 */
import {
  RobotBusyError,
  RobotError,
  RobotMismatchError,
  RobotTimeoutError,
  ReplRobotSession,
  TRANSPORT_PRIORITY,
  WebSocketTransport,
  defaultName,
  fetchRobotStatus,
  normalizeName,
  shortIdFromBleName,
  shortIdFromId,
  type ControlInfo,
  type RobotInfo,
  type RobotSession,
  type RobotSummary,
  type Transport,
  type TransportKind,
} from "@xrpcode/core";
import type { Environment } from "./environment";
import { grantedXrpPorts, requestXrpPort, WebSerialTransport, type SerialPortLike } from "./transports/webserial";
import {
  grantedXrpDevices,
  requestXrpDevice,
  WebBluetoothTransport,
  type BluetoothDeviceLike,
} from "./transports/webbluetooth";

const CLIENT_ID_KEY = "xrpcode.clientId";
const KNOWN_ROBOTS_KEY = "xrpcode.knownRobots";
const RECENT_PAGES_KEY = "xrpcode.recentRobotPages";
const MAX_RECENT_PAGES = 10;
const STATUS_POLL_MS = 5000;
/** How long `identifyPorts()` listens for the REPL prompt after writing "\r". */
const PROBE_LISTEN_MS = 300;
/** Timeout of the `info()` call on an idle port. */
const PROBE_INFO_TIMEOUT_MS = 5000;
/** A port found busy (or failing to open) is not probed again for this long. */
const PROBE_RETRY_MS = 10_000;
/** Fast retry interval while a newly plugged-in port may still be running `/boot.py` (#108). */
const PROBE_FAST_RETRY_MS = 2000;
/** Max silent boot-window probes (~10 s) before assuming a silent program is running. */
const BOOT_PROBE_MAX_ATTEMPTS = 5;
/** What an idle MicroPython REPL prints after a carriage return. */
const REPL_PROMPT = ">>> ";

/** This browser's controller id for the Wi-Fi lease; one per origin, shared by all tabs. */
export function getBrowserClientId(storage: Storage = localStorage): string {
  try {
    const existing = storage.getItem(CLIENT_ID_KEY);
    if (existing) return existing;
  } catch {
    /* storage blocked: fall through to a per-load id */
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const id = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  try {
    storage.setItem(CLIENT_ID_KEY, id);
  } catch {
    /* ignore */
  }
  return id;
}

/** A robot remembered across visits. */
export interface KnownRobot {
  id: string;
  shortId: string;
  name: string;
  model: string;
  lastTransport: TransportKind;
  lastIp: string | null;
  lastSeen: number;
}

export type BrowserEvent = { type: "changed" } | { type: "usbAvailable"; robotId: string };

/** Everything the manager needs from the outside; tests replace parts of it. */
export interface ManagerDeps {
  /** Opens the transport for a connect call (default: Web Serial / Web Bluetooth / Wi-Fi socket). */
  createTransport?(summary: RobotSummary, kind: TransportKind, opts: { takeover?: boolean }): Promise<Transport>;
  /** Page navigation (default: `location.assign`). */
  navigate?(url: string): void;
  /**
   * Opens a granted USB port for `identifyPorts()` (default: `new WebSerialTransport(port)` +
   * `open()`). Must return an already open transport.
   */
  openUsbPort?(port: SerialPortLike): Promise<Transport>;
}

/** Book-keeping for one open link. */
interface Link {
  robotId: string;
  kind: TransportKind;
  session: ReplRobotSession;
  transport: Transport;
  info: RobotInfo;
  /** The port / device behind the link, so `list()` can match granted hardware to the robot. */
  hardware: unknown;
}

/** Default of `deps.openUsbPort`. */
async function defaultOpenUsbPort(port: SerialPortLike): Promise<Transport> {
  const t = new WebSerialTransport(port);
  await t.open();
  return t;
}

/** Rejects with `RobotTimeoutError` when `p` takes longer than `ms`. */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new RobotTimeoutError("The robot did not answer")), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export class BrowserConnectionManager {
  private readonly listeners = new Set<(e: BrowserEvent) => void>();
  private readonly links = new Map<string, Link>();
  /** Hardware seen by `list()`, by summary detail, so `connect` can find the port / device again. */
  private readonly ports = new Map<string, SerialPortLike>();
  private readonly devices = new Map<string, BluetoothDeviceLike>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private pollFailures = 0;
  /** Robot id found on each granted port object by `identifyPorts()` (#85). */
  private readonly portIds = new WeakMap<object, string>();
  /** Ports where the last probe found a running program (value: probe time, ms). */
  private readonly busyPorts = new WeakMap<object, number>();
  /** Ports that gave 0 bytes during `/boot.py` and are in the fast-retry boot window (#108). */
  private readonly bootingPorts = new WeakMap<object, { until: number; attempts: number }>();
  /** Ports that could not be opened by the last probe, e.g. held by another tab (value: probe time, ms). */
  private readonly failedPorts = new WeakMap<object, number>();
  /** Ports queued or currently being probed by `identifyPorts()`. */
  private readonly probingPorts = new WeakSet<object>();
  /** The running `identifyPorts()` call, if any. */
  private identifying: Promise<void> | null = null;
  /** Timer that re-probes booting/busy/failed USB ports while listeners exist. */
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryAt = 0;

  constructor(
    private readonly env: Environment,
    private readonly storage: Storage = localStorage,
    private readonly deps: ManagerDeps = {},
  ) {
    // A granted USB port was plugged in while a robot is connected over another transport:
    // let the UI offer the switch.
    if (env.webSerial) {
      (navigator as Navigator & { serial?: EventTarget }).serial?.addEventListener("connect", () => {
        for (const link of this.links.values()) {
          if (link.kind !== "usb") this.emit({ type: "usbAvailable", robotId: link.robotId });
        }
        this.emit({ type: "changed" });
      });
      (navigator as Navigator & { serial?: EventTarget }).serial?.addEventListener("disconnect", () =>
        this.emit({ type: "changed" }),
      );
    }
  }

  subscribe(cb: (e: BrowserEvent) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
      if (this.listeners.size === 0) this.clearRetryTimer();
    };
  }
  private emit(e: BrowserEvent): void {
    for (const cb of [...this.listeners]) cb(e);
  }

  // -- storage helpers -------------------------------------------------------

  private known(): KnownRobot[] {
    try {
      const raw = JSON.parse(this.storage.getItem(KNOWN_ROBOTS_KEY) ?? "[]");
      return Array.isArray(raw) ? (raw as KnownRobot[]) : [];
    } catch {
      return [];
    }
  }
  private writeKnown(list: KnownRobot[]): void {
    try {
      this.storage.setItem(KNOWN_ROBOTS_KEY, JSON.stringify(list.slice(0, 50)));
    } catch {
      /* storage full or blocked: remembering is a convenience */
    }
  }
  private remember(info: RobotInfo, kind: TransportKind, ip: string | null): void {
    const list = this.known().filter((k) => k.id !== info.id);
    list.unshift({
      id: info.id,
      shortId: info.shortId,
      name: info.name,
      model: info.model,
      lastTransport: kind,
      lastIp: ip ?? info.wifi.ip,
      lastSeen: Date.now(),
    });
    this.writeKnown(list);
  }

  // -- listing ---------------------------------------------------------------

  /** Builds the robot list: connected links, granted hardware, the page's robot, remembered robots. */
  async list(): Promise<RobotSummary[]> {
    const known = this.known();
    const byKey = new Map<string, RobotSummary>();
    /** Finds or creates the summary of a robot known by `shortId` (or an unidentified item). */
    const upsert = (shortId: string | null, fallbackKey: string): RobotSummary => {
      const k = shortId ? known.find((r) => r.shortId === shortId) : undefined;
      const key = k?.id ?? (shortId ? "short:" + shortId : fallbackKey);
      let s = byKey.get(key);
      if (!s) {
        s = {
          id: k?.id ?? null,
          shortId: k?.shortId ?? shortId,
          name: k?.name ?? (shortId ? defaultName(shortId) : null),
          model: k?.model ?? null,
          control: null, // set from the live link below
          transports: {},
          best: null,
          connection: null,
          running: null,
          lastSeen: k?.lastSeen ?? null,
          lastTransport: k?.lastTransport ?? null,
        };
        byKey.set(key, s);
      }
      return s;
    };

    // Remembered robots first: they show as offline in the row of their last transport.
    for (const k of known) {
      const s = upsert(k.shortId, k.id);
      s.transports[k.lastTransport] = { available: false, detail: k.lastIp ?? "" };
    }

    // Connected robots.
    for (const link of this.links.values()) {
      const s = upsert(link.info.shortId, link.robotId);
      s.id = link.robotId;
      s.name = link.info.name;
      s.model = link.info.model;
      s.transports[link.kind] = { available: true, detail: link.kind === "wifi" ? (link.info.wifi.ip ?? "") : (s.transports[link.kind]?.detail ?? link.kind) };
      s.connection = { transport: link.kind, pinned: false, state: link.transport.isOpen ? "connected" : "disconnected" };
      s.running = link.session.running;
      s.control = link.session.control;
      s.lastSeen = Date.now();
    }

    if (this.env.webSerial) {
      const ports = await grantedXrpPorts().catch(() => [] as SerialPortLike[]);
      const ownerOf = (port: SerialPortLike) => [...this.links.values()].find((l) => l.hardware === port);
      let needsProbe = false;
      ports.forEach((port, i) => {
        const detail = `USB port ${i + 1}`;
        this.ports.set(detail, port);
        // A port belongs to a robot through its live link, else through the id that
        // `identifyPorts()` read from it. There is deliberately no guessing from the
        // remembered robots: with two of them it showed an unnamed duplicate (#55, #85).
        const owner = ownerOf(port);
        const knownId = owner ? undefined : this.portIds.get(port);
        const remembered = knownId ? known.find((k) => k.id === knownId) : undefined;
        const s = owner
          ? upsert(owner.info.shortId, owner.robotId)
          : remembered
            ? upsert(remembered.shortId, remembered.id)
            : upsert(null, "usb:" + detail);
        s.transports.usb = { available: true, detail };
        if (owner) return;
        s.lastSeen = Date.now();
        if (!remembered) {
          const isProbing = this.probingPorts.has(port);
          const bootPending = this.bootingPorts.has(port);
          const willProbe = !knownId && !this.recentlyProbed(port);
          if (isProbing || bootPending || willProbe) {
            s.checking = true;
            if (willProbe) needsProbe = true;
            else if (bootPending) this.scheduleRetry(this.retryRemainingMs(port));
          } else {
            // Unidentified item: show whether the last probe found it busy or unopenable.
            s.running = this.busyPorts.has(port) ? true : null;
            if (this.failedPorts.has(port)) s.portBusy = true;
            if (this.recentlyProbed(port)) this.scheduleRetry(this.retryRemainingMs(port));
          }
        }
      });
      // Identify new ports in the background; `list()` itself stays fast.
      if (needsProbe && !this.identifying) void this.identifyPorts();
    }

    if (this.env.webBluetooth) {
      // Only robots with a live Bluetooth link are listed (their summary comes from the links
      // above). Granted devices are not: being granted does not mean the robot is in range
      // (#88). They stay cached for `connect` / `restore`.
      for (const device of await grantedXrpDevices()) {
        this.devices.set(device.name ?? "", device);
      }
    }

    if (this.env.onRobotPage) {
      const status = await fetchRobotStatus(location.host);
      if (status) {
        const s = upsert(status.shortId, status.id);
        s.id = status.id;
        s.shortId = status.shortId;
        s.name = status.name || s.name;
        s.model = status.model || s.model;
        s.transports.wifi = { available: true, detail: location.host };
        s.running = status.running;
        s.lastSeen = Date.now();
      }
    }

    // Finish: `best` is the highest-priority available transport.
    const out = [...byKey.values()];
    for (const s of out) {
      s.best = TRANSPORT_PRIORITY.find((k) => s.transports[k]?.available) ?? null;
    }
    return out;
  }

  // -- identifying USB ports ------------------------------------------------

  /** Remaining ms before a booting/busy/failed port is eligible for re-probing. */
  private retryRemainingMs(port: object): number {
    const boot = this.bootingPorts.get(port);
    if (boot) return Math.max(0, boot.until - Date.now());
    const t = Math.max(this.busyPorts.get(port) ?? 0, this.failedPorts.get(port) ?? 0);
    return t > 0 ? Math.max(0, PROBE_RETRY_MS - (Date.now() - t)) : 0;
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
      this.retryAt = 0;
    }
  }

  /** Re-probes booting/busy/failed ports once the cooldown passes while the page has subscribers. */
  private scheduleRetry(delayMs = PROBE_RETRY_MS): void {
    if (this.listeners.size === 0) return;
    const delay = Math.max(50, delayMs);
    const targetAt = Date.now() + delay;
    if (this.retryTimer !== null && targetAt >= this.retryAt) return;
    this.clearRetryTimer();
    this.retryAt = targetAt;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.retryAt = 0;
      if (this.listeners.size > 0) void this.identifyPorts();
    }, delay);
  }

  /** True when the last probe of `port` is still within its retry cooldown. */
  private recentlyProbed(port: object): boolean {
    return this.retryRemainingMs(port) > 0;
  }

  /**
   * Identifies granted USB ports without interrupting a running program (#85).
   * One run at a time: a second call returns the running one's promise. Never throws.
   */
  identifyPorts(): Promise<void> {
    if (!this.identifying) {
      this.identifying = this.identifyAll().finally(() => {
        this.identifying = null;
      });
    }
    return this.identifying;
  }

  private async identifyAll(): Promise<void> {
    if (!this.env.webSerial) return;
    const ports = await grantedXrpPorts().catch(() => [] as SerialPortLike[]);
    const toProbe = ports.filter((port) => {
      const hasLink = [...this.links.values()].some((l) => l.hardware === port);
      return !hasLink && !this.portIds.has(port) && !this.recentlyProbed(port);
    });
    if (toProbe.length === 0) return;
    for (const port of toProbe) this.probingPorts.add(port);
    this.emit({ type: "changed" });
    for (const port of toProbe) {
      try {
        await this.probePort(port);
      } finally {
        this.probingPorts.delete(port);
        this.emit({ type: "changed" });
      }
    }
  }

  /** Probes one port without sending Ctrl-C. */
  private async probePort(port: SerialPortLike): Promise<void> {
    let transport: Transport;
    try {
      transport = await (this.deps.openUsbPort ?? defaultOpenUsbPort)(port);
    } catch {
      // Another tab (or program) holds the port: list it as in use.
      this.bootingPorts.delete(port);
      this.busyPorts.delete(port);
      this.failedPorts.set(port, Date.now());
      this.scheduleRetry();
      return;
    }
    this.failedPorts.delete(port);
    try {
      // Listen for the prompt. Ctrl-C is never sent here: it would stop a running program.
      let text = "";
      let onChunk: (() => void) | null = null;
      const decoder = new TextDecoder();
      const off = transport.onData((d) => {
        text += decoder.decode(d, { stream: true });
        onChunk?.();
      });
      const waitForPrompt = async (): Promise<boolean> => {
        await transport.write(new TextEncoder().encode("\r"));
        if (text.endsWith(REPL_PROMPT)) return true;
        return new Promise<boolean>((resolve) => {
          let done = false;
          const finish = (ok: boolean) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            onChunk = null;
            resolve(ok);
          };
          const timer = setTimeout(() => finish(text.endsWith(REPL_PROMPT)), PROBE_LISTEN_MS);
          onChunk = () => {
            if (text.endsWith(REPL_PROMPT)) finish(true);
          };
        });
      };

      let idle = await waitForPrompt();
      if (!idle) idle = await waitForPrompt(); // retry once in case boot output or a slow reply delayed >>>
      off();

      if (!idle) {
        const attempts = (this.bootingPorts.get(port)?.attempts ?? 0) + 1;
        if (text === "" && attempts < BOOT_PROBE_MAX_ATTEMPTS) {
          // A silent port right after plug-in is often /boot.py joining Wi-Fi (#108): keep checking and retry soon.
          this.busyPorts.delete(port);
          this.bootingPorts.set(port, { until: Date.now() + PROBE_FAST_RETRY_MS, attempts });
          this.scheduleRetry(PROBE_FAST_RETRY_MS);
          return;
        }
        // A program is running (printed output, or stayed silent past the boot window): remember that.
        this.bootingPorts.delete(port);
        this.busyPorts.set(port, Date.now());
        this.scheduleRetry();
        return;
      }
      // The REPL is idle, so asking for the robot's identity is safe.
      const session = new ReplRobotSession(transport);
      const info = await withTimeout(session.info(), PROBE_INFO_TIMEOUT_MS);
      this.bootingPorts.delete(port);
      this.busyPorts.delete(port);
      this.portIds.set(port, info.id);
      this.remember(info, "usb", null);
    } catch {
      this.bootingPorts.delete(port);
      this.busyPorts.delete(port);
      this.failedPorts.set(port, Date.now());
      this.scheduleRetry();
    } finally {
      // Always release the port so that clicking the card can open it.
      await transport.close().catch(() => undefined);
    }
  }

  // -- remembered robots -----------------------------------------------------

  /** Removes a remembered robot. A robot with a live link stays listed while the link lasts. */
  forget(robotId: string): void {
    this.writeKnown(this.known().filter((k) => k.id !== robotId));
    this.emit({ type: "changed" });
  }

  /** Remembers a robot opened over Wi-Fi (`openRobotPageOverWifi`, #130). */
  rememberWifiRobot(info: { id: string; name?: string; model?: string; lastIp: string | null }): void {
    let shortId: string;
    try {
      shortId = shortIdFromId(info.id);
    } catch {
      return;
    }
    const existing = this.rememberedRobot(info.id);
    const list = this.known().filter((k) => k.id !== info.id);
    list.unshift({
      id: info.id,
      shortId,
      name: info.name ?? existing?.name ?? defaultName(shortId),
      model: info.model ?? existing?.model ?? "XRP",
      lastTransport: "wifi",
      lastIp: info.lastIp ?? existing?.lastIp ?? null,
      lastSeen: Date.now(),
    });
    this.writeKnown(list);
    this.emit({ type: "changed" });
  }

  /** The stored entry of a remembered robot (the panel needs `name` and `lastIp` for "Open over Wi-Fi"). */
  rememberedRobot(robotId: string): KnownRobot | null {
    return this.known().find((k) => k.id === robotId) ?? null;
  }

  // -- connecting ------------------------------------------------------------

  /** Opens the transport for `summary` (default factory). */
  private async defaultTransport(summary: RobotSummary, kind: TransportKind, opts: { takeover?: boolean }): Promise<Transport> {
    if (kind === "wifi") {
      if (!this.env.onRobotPage) throw new RobotError("unsupported", "Wi-Fi needs the robot's own page or the app");
      const t = new WebSocketTransport({ host: location.host, clientId: getBrowserClientId(this.storage), takeover: opts.takeover });
      await t.open();
      return t;
    }
    if (kind === "usb") {
      const detail = summary.transports.usb?.detail ?? "";
      let port = this.ports.get(detail) ?? [...this.links.values()].find((l) => l.robotId === summary.id)?.hardware;
      if (!port) {
        await this.list();
        port = this.ports.get(detail);
      }
      if (!port) throw new RobotError("not_found", "The USB port is not available");
      const t = new WebSerialTransport(port as SerialPortLike);
      await t.open();
      this.bootingPorts.delete(port);
      this.busyPorts.delete(port);
      this.failedPorts.delete(port);
      return t;
    }
    const detail = summary.transports.bluetooth?.detail ?? "";
    let device = this.devices.get(detail);
    if (!device) {
      await this.list();
      device = this.devices.get(detail);
    }
    if (!device) throw new RobotError("not_found", "The Bluetooth device is not available");
    const t = new WebBluetoothTransport(device);
    await t.open();
    return t;
  }

  /**
   * Opens `transport` for `summary`, identifies the robot and makes it the
   * active link. The previous link to the same robot closes only after the new
   * `info()` matched; on a mismatch the old link stays.
   */
  async connect(summary: RobotSummary, transport: TransportKind, opts: { takeover?: boolean } = {}): Promise<RobotSession> {
    // Already linked over this transport (e.g. the user went back to the selection page and
    // clicked the same robot): reuse the session. Reopening a Web Serial port that is still
    // open throws "port is already open" (bug #61). A closed session has left `links` already.
    const live = summary.id ? this.links.get(summary.id) : undefined;
    if (live && live.kind === transport) {
      // Already read-only on this link: Take over claims the lease without reopening it (#131).
      if (opts.takeover && live.session.control.state === "read_only") await live.session.claimControl(true);
      return live.session;
    }
    // Opening a port that `identifyPorts()` is probing would fail: wait for the probe to end.
    if (transport === "usb" && this.identifying) await this.identifying;
    const t = await (this.deps.createTransport ?? this.defaultTransport.bind(this))(summary, transport, opts);
    return this.adopt(t, summary.id, transport, null, summary.transports[transport]?.detail ?? null, opts.takeover === true);
  }

  /** Common tail of `connect` / `searchUsb` / `searchBluetooth`. */
  private async adopt(
    t: Transport,
    expectedId: string | null,
    kind: TransportKind,
    hardware: unknown,
    detail: string | null,
    takeover = false,
  ): Promise<RobotSession> {
    const session = new ReplRobotSession(t, { ...(expectedId ? { expectedId } : {}), clientId: getBrowserClientId(this.storage) });
    let info: RobotInfo;
    try {
      let fromStatus: RobotInfo | null = null;
      if (kind === "wifi") {
        // On the robot page the status already says who we talk to, so the running program is left alone.
        fromStatus = await this.infoFromStatus();
      } else {
        // Claim the controller lease before talking to the robot (#131).
        const control = await session.claimControl(takeover);
        if (control.state === "read_only" && control.reason === "running") {
          // A running program hides the robot's identity: only a robot we already know may
          // stay connected (read-only) without `info()`.
          const knownId = expectedId ?? (hardware ? (this.portIds.get(hardware as object) ?? null) : null);
          const remembered = knownId ? this.known().find((k) => k.id === knownId) : undefined;
          if (!remembered) throw new RobotBusyError("A program is running on the robot");
          fromStatus = this.infoFromKnown(remembered);
        }
      }
      // `info()` enters the raw REPL and checks the id (RobotMismatchError closes the transport).
      info = fromStatus ?? (await session.info());
    } catch (e) {
      await t.close().catch(() => undefined);
      throw e;
    }
    if (expectedId !== null && info.id !== expectedId) {
      await t.close().catch(() => undefined);
      throw new RobotMismatchError("This is a different robot than expected");
    }

    // One active link per robot: close the old one now that the new one is verified.
    const old = this.links.get(info.id);
    const link: Link = { robotId: info.id, kind, session, transport: t, info, hardware };
    this.links.set(info.id, link);
    if (old) await old.session.close().catch(() => undefined);

    // Lease changes (another device took over, our own claim) reach the robot list.
    session.onControl(() => this.emit({ type: "changed" }));
    session.onClose(() => {
      if (this.links.get(info.id) === link) this.links.delete(info.id);
      this.emit({ type: "changed" });
      if (this.links.size === 0) this.stopPolling();
    });
    this.remember(info, kind, kind === "wifi" ? (detail ?? info.wifi.ip) : info.wifi.ip);

    // A later refreshInfo() (e.g. after a rename in the Connection tab) must reach the robot
    // list, so Site sees the new name and moves the URL to the new slug (bug #60).
    const refresh = session.refreshInfo.bind(session);
    session.refreshInfo = async () => {
      const fresh = await refresh();
      if (this.links.get(info.id) === link) {
        link.info = fresh;
        this.remember(fresh, kind, kind === "wifi" ? (detail ?? fresh.wifi.ip) : fresh.wifi.ip);
        this.emit({ type: "changed" });
      }
      return fresh;
    };
    if (kind === "wifi" && t instanceof WebSocketTransport) this.startPolling(t);
    this.emit({ type: "changed" });
    return session;
  }

  /** Remembered identity of a robot whose REPL is busy (read-only session, no `info()`). */
  private infoFromKnown(k: KnownRobot): RobotInfo {
    return {
      id: k.id,
      shortId: k.shortId,
      name: k.name,
      model: k.model,
      firmware: "",
      xrplib: null,
      service: null,
      wifi: { configured: false, ssid: null, connected: false, ip: k.lastIp },
    };
  }

  /** `RobotInfo` from the robot service's status (robot page), without touching the REPL. */
  private async infoFromStatus(): Promise<RobotInfo | null> {
    const st = await fetchRobotStatus(location.host);
    if (!st) return null;
    return {
      id: st.id,
      shortId: st.shortId,
      name: st.name,
      model: st.model,
      firmware: st.firmware,
      xrplib: st.xrplib,
      service: st.service,
      wifi: { configured: true, ssid: st.wifi.ssid, connected: true, ip: st.wifi.ip },
    };
  }

  /** Chooser -> open -> `info()` -> remember. */
  async searchUsb(): Promise<RobotSession> {
    const port = await requestXrpPort();
    const t = new WebSerialTransport(port);
    await t.open();
    return this.adopt(t, null, "usb", port, null);
  }

  async searchBluetooth(): Promise<RobotSession> {
    const device = await requestXrpDevice();
    const t = new WebBluetoothTransport(device);
    await t.open();
    return this.adopt(t, null, "bluetooth", device, device.name ?? null);
  }

  session(robotId: string): RobotSession | null {
    return this.links.get(robotId)?.session ?? null;
  }

  /**
   * Takes the controller lease (#131). USB/Bluetooth sessions claim with `takeover`; the robot
   * page's Wi-Fi session reconnects with `takeover: true` (a Wi-Fi session is never read-only).
   */
  async takeOver(robotId: string): Promise<ControlInfo> {
    const link = this.links.get(robotId);
    if (!link) throw new RobotError("not_found", "The robot is not connected");
    if (link.kind !== "wifi") {
      const control = await link.session.claimControl(true);
      this.emit({ type: "changed" });
      return control;
    }
    const summary = (await this.list()).find((s) => s.id === robotId);
    if (!summary) throw new RobotError("not_found", "Unknown robot");
    const t = await (this.deps.createTransport ?? this.defaultTransport.bind(this))(summary, "wifi", { takeover: true });
    const session = (await this.adopt(t, robotId, "wifi", null, summary.transports.wifi?.detail ?? null, true)) as ReplRobotSession;
    return session.control;
  }

  /** Closes every link (used when the app takes over). */
  async closeAll(): Promise<void> {
    this.clearRetryTimer();
    await Promise.all([...this.links.values()].map((l) => l.session.close().catch(() => undefined)));
  }

  /**
   * Re-opens the last transport of a robot that reset on purpose, every second
   * until it works. Throws `RobotTimeoutError` after `timeoutMs`.
   * `transport` (#119) overrides the kind of the last link, e.g. to stay on USB while
   * the robot also comes back over Wi-Fi.
   */
  async reconnect(robotId: string, timeoutMs = 20_000, transport?: TransportKind): Promise<RobotSession> {
    const deadline = Date.now() + timeoutMs;
    const last = this.links.get(robotId);
    const kind: TransportKind | undefined =
      transport ?? last?.kind ?? this.known().find((k) => k.id === robotId)?.lastTransport;
    if (!kind) throw new RobotError("not_found", "Unknown robot");
    // The old link is gone or about to be; close it quietly so the port is free.
    if (last) await last.session.close().catch(() => undefined);
    for (;;) {
      try {
        const summary = (await this.list()).find((s) => s.id === robotId) ?? {
          id: robotId, shortId: null, name: null, model: null, transports: {}, best: null, connection: null, running: null, control: null, lastSeen: null,
        };
        return await this.connect(summary, kind);
      } catch {
        if (Date.now() + 1000 > deadline) throw new RobotTimeoutError("The robot did not come back in time");
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }

  /**
   * After a page reload: tries to re-open the robot with this URL slug without a
   * chooser (granted USB port / Bluetooth device). Resolves `null` if it cannot.
   */
  async restore(match: (s: RobotSummary) => boolean): Promise<RobotSession | null> {
    const robots = (await this.list()).filter(match);
    for (const robot of robots) {
      if (this.links.has(robot.id ?? "")) continue;
      // `list()` does not show granted Bluetooth devices (they may be out of range), but a
      // restore may still try the granted device that belongs to this robot.
      const s = this.withGrantedBluetooth(robot);
      for (const kind of ["usb", "bluetooth"] as const) {
        if (!s.transports[kind]?.available) continue;
        try {
          return await this.connect(s, kind);
        } catch {
          /* try the next transport */
        }
      }
    }
    return null;
  }

  /** `summary` with its granted Bluetooth device (matched by short id) marked available, for `restore`. */
  private withGrantedBluetooth(summary: RobotSummary): RobotSummary {
    if (summary.transports.bluetooth?.available || !summary.shortId) return summary;
    for (const [name] of this.devices) {
      if (shortIdFromBleName(name) !== summary.shortId) continue;
      return { ...summary, transports: { ...summary.transports, bluetooth: { available: true, detail: name } } };
    }
    return summary;
  }

  // -- robot page: status polling -------------------------------------------

  /** Polls `/xrp/status` every 5 s; two failures in a row mean the network dropped silently. */
  private startPolling(t: WebSocketTransport): void {
    this.stopPolling();
    this.pollFailures = 0;
    this.pollTimer = setInterval(() => {
      void fetchRobotStatus(location.host).then((status) => {
        this.pollFailures = status ? 0 : this.pollFailures + 1;
        if (this.pollFailures >= 2) {
          this.pollFailures = 0;
          t.markLost();
        }
      });
    }, STATUS_POLL_MS);
  }
  private stopPolling(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
  }

  // -- robot pages -----------------------------------------------------------

  /** Opens the robot's own page: `http://<ip>/` or `http://<name>.local/`. */
  openRobotPage(input: string): void {
    const text = input.trim();
    let host: string;
    let stored: string;
    if (IPV4.test(text)) {
      host = text;
      stored = text;
    } else {
      const name = normalizeName(text);
      if (!name) throw new RobotError("invalid_name", "Enter a robot name or an IP address");
      const known = this.known().find((k) => normalizeName(k.name) === name && k.lastIp);
      host = known?.lastIp ?? `${name}.local`;
      stored = name;
    }
    const recent = [stored, ...this.recentRobotPages().filter((r) => r !== stored)].slice(0, MAX_RECENT_PAGES);
    try {
      this.storage.setItem(RECENT_PAGES_KEY, JSON.stringify(recent));
    } catch {
      /* ignore */
    }
    (this.deps.navigate ?? ((url) => location.assign(url)))("http://" + host + "/");
  }

  recentRobotPages(): string[] {
    try {
      const raw = JSON.parse(this.storage.getItem(RECENT_PAGES_KEY) ?? "[]");
      return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  }
}
