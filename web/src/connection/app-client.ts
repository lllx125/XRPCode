/**
 * Everything the website says to the local xrpVibe app (see
 * `specs/connection.md` -> "app-client.ts"). Coding Panel's `WorkspaceClient`
 * and Agent's `AgentClient` use `appRequest` / `appSocket` too, so errors and
 * reconnects behave the same everywhere.
 */
import {
  APP_BASE_URL,
  RobotError,
  XppFilter,
  encodeXpp,
  robotErrorFromJson,
  type CloseReason,
  type ControlInfo,
  type DirEntry,
  type ExecResult,
  type RobotInfo,
  type RobotSession,
  type RobotSummary,
  type TransportKind,
  type XppMessage,
} from "@xrpcode/core";

// ---------------------------------------------------------------------------
// appRequest / appSocket
// ---------------------------------------------------------------------------

export interface AppRequestInit {
  method?: string;
  /** Sent as a JSON body. */
  json?: unknown;
  /** Sent as is (e.g. raw file bytes); wins over `json`. */
  body?: BodyInit;
  /** Abort after this long; `0` waits forever. Default 15 s. */
  timeoutMs?: number;
}

/**
 * `fetch` against the app with JSON in and out. Returns the parsed JSON, a
 * `Uint8Array` for `application/octet-stream`, and `undefined` for `204` or any empty 2xx body.
 * A non-2xx answer with a `{code, message}` body throws the matching
 * `RobotError` subclass; a network failure throws `RobotError("app_unreachable")`.
 */
export async function appRequest<T>(path: string, init: AppRequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {};
  let body: BodyInit | undefined = init.body;
  if (body === undefined && init.json !== undefined) {
    body = JSON.stringify(init.json);
    headers["content-type"] = "application/json";
  } else if (body !== undefined && !(typeof body === "string")) {
    headers["content-type"] = "application/octet-stream";
  }

  const controller = new AbortController();
  const timeoutMs = init.timeoutMs ?? 15_000;
  const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;
  let res: Response;
  try {
    res = await fetch(APP_BASE_URL + path, { method: init.method ?? "GET", headers, body, signal: controller.signal });
  } catch {
    throw new RobotError("app_unreachable", "The xrpVibe app is not reachable");
  } finally {
    if (timer) clearTimeout(timer);
  }

  if (!res.ok) {
    let parsed: { code?: string; message?: string } | null = null;
    try {
      parsed = (await res.json()) as { code?: string; message?: string };
    } catch {
      /* not JSON */
    }
    if (parsed && typeof parsed.code === "string") throw robotErrorFromJson({ code: parsed.code, message: parsed.message });
    throw new RobotError("app_error", `The xrpVibe app answered HTTP ${res.status}`);
  }
  if (res.status === 204 || res.headers.get("content-length") === "0") return undefined as T;
  const type = res.headers.get("content-type") ?? "";
  if (type.includes("application/octet-stream")) return new Uint8Array(await res.arrayBuffer()) as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export interface AppSocket {
  send(data: string | Uint8Array): void;
  close(): void;
}

/**
 * A WebSocket to the app that reconnects every 2 s until `close()` is called.
 * Messages sent while it is not open are kept (up to 200) and flushed on open.
 */
export function appSocket(
  path: string,
  handlers: { onMessage(data: string | ArrayBuffer): void; onOpen?(): void },
): AppSocket {
  const url = APP_BASE_URL.replace(/^http/, "ws") + path;
  let ws: WebSocket | null = null;
  let closed = false;
  let retry: ReturnType<typeof setTimeout> | null = null;
  const pending: (string | Uint8Array)[] = [];

  const open = () => {
    if (closed) return;
    const socket = new WebSocket(url);
    socket.binaryType = "arraybuffer";
    ws = socket;
    socket.onopen = () => {
      while (pending.length > 0) socket.send(pending.shift() as string);
      handlers.onOpen?.();
    };
    socket.onmessage = (ev: MessageEvent) => handlers.onMessage(ev.data as string | ArrayBuffer);
    socket.onerror = () => {
      /* a close event follows */
    };
    socket.onclose = () => {
      if (ws === socket) ws = null;
      if (!closed) retry = setTimeout(open, 2000);
    };
  };
  open();

  return {
    send(data) {
      if (ws && ws.readyState === 1) ws.send(data as string);
      else if (pending.length < 200) pending.push(data);
    },
    close() {
      closed = true;
      if (retry) clearTimeout(retry);
      const socket = ws;
      ws = null;
      socket?.close();
    },
  };
}

// ---------------------------------------------------------------------------
// App presence
// ---------------------------------------------------------------------------

export interface AppInfo {
  version: string;
  clientId: string;
  /** A newer app release found by the app's own GitHub check (`null` when up to date or unknown). */
  update: { version: string; url: string } | null;
}

/**
 * The oldest app version whose local API this website supports. Raise it whenever the
 * site starts using a new app route; older apps then get a "required" update banner.
 */
export const MIN_APP_VERSION = "0.1.0";

/**
 * True when dotted numeric version `a` is older than `b` (`0.9.1` < `0.10.0`).
 * A leading `v` is ignored and missing or non-numeric parts count as 0.
 */
export function isOlderVersion(a: string, b: string): boolean {
  const parts = (v: string) => v.replace(/^v/i, "").split(".").map((x) => Number.parseInt(x, 10) || 0);
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0;
  }
  return false;
}

/** Reads the health response's `update` field; anything malformed is `null`. */
function parseUpdate(u: unknown): AppInfo["update"] {
  if (!u || typeof u !== "object") return null;
  const { version, url } = u as { version?: unknown; url?: unknown };
  return typeof version === "string" && typeof url === "string" && /^https:\/\//.test(url) ? { version, url } : null;
}

/** `GET /api/health`; `null` when the app is not running, blocked, or not ours. */
export async function probeApp(timeoutMs = 800): Promise<AppInfo | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(APP_BASE_URL + "/api/health", { signal: controller.signal });
    if (!res.ok) return null;
    const j = (await res.json()) as { app?: string; version?: string; client_id?: string; update?: unknown };
    if (j.app !== "xrpcode") return null;
    return { version: String(j.version ?? ""), clientId: String(j.client_id ?? ""), update: parseUpdate(j.update) };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Starts the app through its URL scheme. Must be called from a click handler. */
export function launchApp(): void {
  location.href = "xrpcode://open";
}

/** Probes every second until the app answers or `timeoutMs` pass. */
export async function waitForApp(timeoutMs = 15_000): Promise<AppInfo | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const info = await probeApp();
    if (info) return info;
    if (Date.now() + 1000 > deadline) return null;
    await new Promise((r) => setTimeout(r, 1000));
  }
}

// ---------------------------------------------------------------------------
// AppClient
// ---------------------------------------------------------------------------

export type AppEvent =
  | { type: "robots"; robots: RobotSummary[] }
  | { type: "state"; robotId: string; connection: RobotSummary["connection"] }
  | { type: "closed"; robotId: string; reason: CloseReason };

const BASE = "/api/connection/robots";

export class AppClient {
  private readonly listeners = new Set<(event: AppEvent) => void>();
  private events: AppSocket | null = null;
  /** Latest summaries, kept current by the events socket; sessions read `running` / transport from it. */
  private readonly latest = new Map<string, RobotSummary>();
  private readonly sessions = new Map<string, AppRobotSession>();

  async robots(): Promise<RobotSummary[]> {
    const robots = await appRequest<RobotSummary[]>(BASE);
    this.applyRobots(robots);
    return robots;
  }

  /** The cached summary of a robot (null before the first list). */
  summaryOf(robotId: string): RobotSummary | null {
    return this.latest.get(robotId) ?? null;
  }

  private applyRobots(robots: RobotSummary[]): void {
    this.latest.clear();
    for (const r of robots) if (r.id) this.latest.set(r.id, r);
  }

  /** All subscribers share one events socket; it closes with the last unsubscribe. */
  subscribe(cb: (event: AppEvent) => void): () => void {
    this.listeners.add(cb);
    if (!this.events) {
      this.events = appSocket("/api/connection/events", {
        onMessage: (data) => {
          if (typeof data !== "string") return;
          let ev: AppEvent;
          try {
            ev = JSON.parse(data) as AppEvent;
          } catch {
            return;
          }
          if (ev.type === "robots") this.applyRobots(ev.robots);
          else if (ev.type === "state") {
            const s = this.latest.get(ev.robotId);
            if (s) this.latest.set(ev.robotId, { ...s, connection: ev.connection });
          }
          for (const l of [...this.listeners]) l(ev);
        },
      });
    }
    return () => {
      this.listeners.delete(cb);
      if (this.listeners.size === 0) {
        this.events?.close();
        this.events = null;
      }
    };
  }

  async connect(robotKey: string, opts: { transport?: TransportKind; takeover?: boolean } = {}): Promise<void> {
    await appRequest(`${BASE}/${encodeURIComponent(robotKey)}/connect`, {
      method: "POST",
      json: opts,
      timeoutMs: 60_000,
    });
  }

  async disconnect(robotId: string): Promise<void> {
    await appRequest(`${BASE}/${encodeURIComponent(robotId)}/disconnect`, { method: "POST" });
  }

  /** `null` unpins and returns to the automatic transport order. */
  async switchTransport(robotId: string, transport: TransportKind | null): Promise<void> {
    await appRequest(`${BASE}/${encodeURIComponent(robotId)}/switch`, {
      method: "POST",
      json: { transport },
      timeoutMs: 60_000,
    });
  }

  /** Takes the controller lease from another device (#131); any transport. */
  async takeOver(robotId: string): Promise<ControlInfo> {
    const control = await appRequest<ControlInfo>(`${BASE}/${encodeURIComponent(robotId)}/take-over`, {
      method: "POST",
      timeoutMs: 60_000,
    });
    // Keep the cache current until the next `robots` event arrives.
    const s = this.latest.get(robotId);
    if (s) this.latest.set(robotId, { ...s, control });
    return control;
  }

  /** One wrapper per robot id, so every caller shares listeners and the console socket. */
  session(robotId: string): AppRobotSession {
    let s = this.sessions.get(robotId);
    if (!s) {
      s = new AppRobotSession(this, robotId);
      this.sessions.set(robotId, s);
    }
    return s;
  }
}

// ---------------------------------------------------------------------------
// AppRobotSession
// ---------------------------------------------------------------------------

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(Math.floor(hex.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** `RobotSession` backed by the app's HTTP API; each method maps to one route of `api.ts`. */
export class AppRobotSession implements RobotSession {
  /** The app claims the lease by itself; this follows the robot's summary (`pending` until one arrives). */
  get control(): ControlInfo {
    return this.client.summaryOf(this.robotId)?.control ?? { state: "pending", holder: null, reason: null };
  }
  /** Fires whenever the summary's `control` changes (events from the app). */
  onControl(cb: (c: ControlInfo) => void): () => void {
    let last = JSON.stringify(this.control);
    return this.client.subscribe((ev) => {
      if (ev.type === "closed") return;
      const now = this.control;
      const key = JSON.stringify(now);
      if (key === last) return;
      last = key;
      cb(now);
    });
  }
  /** `takeover` calls the app's take-over route; otherwise returns the current state. */
  claimControl(takeover?: boolean): Promise<ControlInfo> {
    return takeover ? this.client.takeOver(this.robotId) : Promise.resolve(this.control);
  }
  private readonly base: string;
  private infoCache: Promise<RobotInfo> | null = null;
  private socket: AppSocket | null = null;
  private runningLocal = false;
  private xppActiveFlag = false;
  private readonly xppFilter = new XppFilter();

  private readonly consoleListeners = new Set<(d: Uint8Array) => void>();
  private readonly xppListeners = new Set<(m: XppMessage) => void>();
  private readonly activeListeners = new Set<(a: boolean) => void>();
  private readonly closeListeners = new Set<(r: CloseReason) => void>();
  private unsubscribeEvents: (() => void) | null = null;

  constructor(
    private readonly client: AppClient,
    readonly robotId: string,
  ) {
    this.base = `${BASE}/${encodeURIComponent(robotId)}`;
  }

  get transportKind(): TransportKind {
    return this.client.summaryOf(this.robotId)?.connection?.transport ?? "usb";
  }
  get running(): boolean {
    return this.runningLocal || this.client.summaryOf(this.robotId)?.running === true;
  }
  get xppActive(): boolean {
    return this.xppActiveFlag;
  }

  // -- console socket (binary console bytes + JSON xpp frames) --------------

  /** Opens the console socket on first use and listens for the robot closing. */
  private ensureSocket(): AppSocket {
    if (!this.unsubscribeEvents) {
      this.unsubscribeEvents = this.client.subscribe((ev) => {
        if (ev.type === "closed" && ev.robotId === this.robotId) this.handleClosed(ev.reason);
      });
    }
    if (!this.socket) {
      this.socket = appSocket(`${this.base}/console`, {
        onMessage: (data) => {
          if (typeof data !== "string") {
            const bytes = new Uint8Array(data);
            for (const cb of [...this.consoleListeners]) cb(bytes);
            return;
          }
          let msg: { type?: string; hex?: string; active?: boolean };
          try {
            msg = JSON.parse(data);
          } catch {
            return;
          }
          if (msg.type === "xpp" && typeof msg.hex === "string") {
            for (const m of this.xppFilter.pushXppOnly(fromHex(msg.hex))) for (const cb of [...this.xppListeners]) cb(m);
          } else if (msg.type === "xpp_active") {
            this.setXppActive(msg.active === true);
          }
        },
      });
    }
    return this.socket;
  }

  private setXppActive(active: boolean): void {
    if (this.xppActiveFlag === active) return;
    this.xppActiveFlag = active;
    for (const cb of [...this.activeListeners]) cb(active);
  }

  private handleClosed(reason: CloseReason): void {
    this.setXppActive(false);
    this.runningLocal = false;
    this.infoCache = null;
    this.socket?.close();
    this.socket = null;
    this.unsubscribeEvents?.();
    this.unsubscribeEvents = null;
    for (const cb of [...this.closeListeners]) cb(reason);
  }

  // -- RobotSession ----------------------------------------------------------

  info(): Promise<RobotInfo> {
    if (!this.infoCache) {
      this.infoCache = appRequest<RobotInfo>(`${this.base}/info?refresh=0`);
      this.infoCache.catch(() => (this.infoCache = null));
    }
    return this.infoCache;
  }
  refreshInfo(): Promise<RobotInfo> {
    this.infoCache = appRequest<RobotInfo>(`${this.base}/info?refresh=1`);
    this.infoCache.catch(() => (this.infoCache = null));
    return this.infoCache;
  }
  exec(code: string, timeoutMs?: number): Promise<ExecResult> {
    return appRequest<ExecResult>(`${this.base}/exec`, {
      method: "POST",
      json: { code, timeoutMs },
      // The app enforces `timeoutMs` on the robot; allow a little extra for the round trip.
      timeoutMs: (timeoutMs ?? 10_000) + 5000,
    });
  }
  async run(path: string, onOutput: (data: Uint8Array) => void, source?: string): Promise<ExecResult> {
    // The app's run route takes files only; nothing on the website runs loose source code.
    if (source !== undefined) throw new RobotError("not_supported", "Running source code is not supported here");
    this.ensureSocket();
    const off = this.onConsole(onOutput);
    this.runningLocal = true;
    try {
      return await appRequest<ExecResult>(`${this.base}/run`, { method: "POST", json: { path }, timeoutMs: 0 });
    } finally {
      off();
      this.runningLocal = false;
    }
  }
  async stop(): Promise<void> {
    await appRequest(`${this.base}/stop`, { method: "POST", timeoutMs: 30_000 });
  }
  listDir(path: string): Promise<DirEntry[]> {
    return appRequest<DirEntry[]>(`${this.base}/files?path=${encodeURIComponent(path)}`);
  }
  async readFile(path: string, onProgress?: (done: number, total: number) => void): Promise<Uint8Array> {
    const bytes = await appRequest<Uint8Array>(`${this.base}/file?path=${encodeURIComponent(path)}`, { timeoutMs: 120_000 });
    onProgress?.(bytes.length, bytes.length);
    return bytes;
  }
  async writeFile(path: string, data: Uint8Array, onProgress?: (done: number, total: number) => void): Promise<void> {
    await appRequest(`${this.base}/file?path=${encodeURIComponent(path)}`, {
      method: "PUT",
      body: data as unknown as BodyInit,
      timeoutMs: 120_000,
    });
    onProgress?.(data.length, data.length);
  }
  async rename(src: string, dst: string): Promise<void> {
    await appRequest(`${this.base}/rename`, { method: "POST", json: { src, dst } });
  }
  async remove(path: string): Promise<void> {
    await appRequest(`${this.base}/file?path=${encodeURIComponent(path)}`, { method: "DELETE" });
  }
  async mkdir(path: string): Promise<void> {
    await appRequest(`${this.base}/mkdir`, { method: "POST", json: { path } });
  }
  async consoleWrite(data: Uint8Array): Promise<void> {
    this.ensureSocket().send(data);
  }
  onConsole(cb: (data: Uint8Array) => void): () => void {
    this.ensureSocket();
    this.consoleListeners.add(cb);
    return () => this.consoleListeners.delete(cb);
  }
  async identify(): Promise<void> {
    await appRequest(`${this.base}/identify`, { method: "POST" });
  }
  onClose(cb: (reason: CloseReason) => void): () => void {
    this.ensureSocket();
    this.closeListeners.add(cb);
    return () => this.closeListeners.delete(cb);
  }
  async close(): Promise<void> {
    await this.client.disconnect(this.robotId);
  }
  onXpp(cb: (msg: XppMessage) => void): () => void {
    this.ensureSocket();
    this.xppListeners.add(cb);
    return () => this.xppListeners.delete(cb);
  }
  onXppActive(cb: (active: boolean) => void): () => void {
    this.ensureSocket();
    this.activeListeners.add(cb);
    return () => this.activeListeners.delete(cb);
  }
  async sendXpp(msg: XppMessage): Promise<void> {
    if (!this.xppActiveFlag) return;
    this.ensureSocket().send(JSON.stringify({ type: "xpp", hex: toHex(encodeXpp(msg)) }));
  }
}
