/**
 * React side of Connection: `ConnectionProvider`, `useConnection`, `useRobot`
 * and `ThumbnailContext` (see `specs/connection.md` -> "react.tsx").
 *
 * The provider owns either an `AppClient` (the local app is running) or a
 * `BrowserConnectionManager` (no app) and hides the difference behind one
 * hook, so Site, Coding Panel, Digital Twin and Agent never care which one is
 * active.
 */
import {
  RobotError,
  RobotTimeoutError,
  resolveSlug,
  summaryKey,
  type ConnectionState,
  type ControlInfo,
  type RobotSession,
  type RobotSummary,
  type TransportKind,
} from "@xrpcode/core";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppClient, probeApp, type AppEvent, type AppInfo } from "./app-client";
import { detectEnvironment, type Environment } from "./environment";
import { BrowserConnectionManager } from "./manager";

export type ConnectionMode = "app" | "browser" | "robotPage";

export interface ConnectOptions {
  transport?: TransportKind;
  takeover?: boolean;
}

export interface ConnectionValue {
  mode: ConnectionMode;
  env: Environment;
  /** False until the first app probe finished (so the UI does not flash the app gate). */
  ready: boolean;
  /** The local app's last health answer (version, available update); `null` outside app mode. */
  app: AppInfo | null;
  robots: RobotSummary[];
  connect(summary: RobotSummary, opts?: ConnectOptions): Promise<RobotSession>;
  disconnect(robotId: string): Promise<void>;
  switchTransport(robotId: string, transport: TransportKind | null): Promise<void>;
  /** Waits for a robot that reset on purpose and connects it again. Throws `RobotTimeoutError`. */
  reconnect(robotId: string, timeoutMs?: number, opts?: { transport?: TransportKind }): Promise<RobotSession>;
  /** The session of a connected robot (`null` when not connected). */
  sessionFor(robotId: string): RobotSession | null;
  /** The browser-side manager (choosers, robot pages); `null` in app mode. */
  browser: BrowserConnectionManager | null;
  /** Probes the app now (after the user launched it) instead of waiting for the next poll. */
  recheckApp(): Promise<void>;
  /** Re-reads the robot list now (e.g. after a chooser added a robot). */
  refresh(): Promise<void>;
  /** Takes the controller lease of a robot from another device (#131). Any transport. */
  takeOver(robotId: string): Promise<ControlInfo>;
}

const ConnectionContext = createContext<ConnectionValue | null>(null);

/** Twin thumbnail lookup by robot id; provided by Digital Twin's `<TwinThumbnailProvider>`. */
export const ThumbnailContext = createContext<(robotId: string) => string | null>(() => null);

const REPROBE_MS = 5000;
const PAGE_POLL_MS = 5000;

export function ConnectionProvider({ children }: { children: ReactNode }) {
  const env = useMemo(() => detectEnvironment(), []);
  const [mode, setMode] = useState<ConnectionMode>(env.onRobotPage ? "robotPage" : "browser");
  const [ready, setReady] = useState(env.onRobotPage);
  const [app, setApp] = useState<AppInfo | null>(null);
  const [robots, setRobots] = useState<RobotSummary[]>([]);

  const client = useMemo(() => new AppClient(), []);
  const manager = useMemo(() => new BrowserConnectionManager(env), [env]);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const robotsRef = useRef(robots);
  robotsRef.current = robots;

  // -- app detection ---------------------------------------------------------
  const cancelledRef = useRef(false);
  const recheckApp = useCallback(async () => {
    if (env.onRobotPage) return;
    const info = await probeApp();
    if (cancelledRef.current) return;
    setApp(info);
    if (info) {
      // The app owns all connections now: release any browser-held port.
      if (modeRef.current !== "app") void manager.closeAll();
      setMode("app");
    } else if (modeRef.current === "app") {
      setMode("browser");
    }
    setReady(true);
  }, [env, manager]);

  useEffect(() => {
    cancelledRef.current = false;
    void recheckApp();
    // Launching the app later switches to app mode; only worth polling where the app can run.
    const timer = env.appSupported ? setInterval(() => void recheckApp(), REPROBE_MS) : null;
    return () => {
      cancelledRef.current = true;
      if (timer) clearInterval(timer);
    };
  }, [env, recheckApp]);

  // -- robot list ------------------------------------------------------------
  const refresh = useCallback(async () => {
    if (modeRef.current === "app") setRobots(await client.robots().catch(() => robotsRef.current));
    else setRobots(await manager.list().catch(() => robotsRef.current));
  }, [client, manager]);

  useEffect(() => {
    let cancelled = false;
    if (mode === "app") {
      void client.robots().then((r) => !cancelled && setRobots(r), () => undefined);
      const off = client.subscribe((ev: AppEvent) => {
        if (ev.type === "robots") setRobots(ev.robots);
        else if (ev.type === "state") {
          setRobots((cur) => cur.map((r) => (r.id === ev.robotId ? { ...r, connection: ev.connection } : r)));
        }
      });
      return () => {
        cancelled = true;
        off();
      };
    }
    void manager.list().then((r) => !cancelled && setRobots(r), () => undefined);
    const off = manager.subscribe(() => {
      void manager.list().then((r) => !cancelled && setRobots(r), () => undefined);
    });
    // On the robot page nothing else tells us the robot came or went.
    const timer = mode === "robotPage" ? setInterval(() => void refresh(), PAGE_POLL_MS) : null;
    return () => {
      cancelled = true;
      off();
      if (timer) clearInterval(timer);
    };
  }, [mode, client, manager, refresh]);

  // After a page reload, reopen the robot named in the URL without a chooser.
  useEffect(() => {
    if (mode !== "browser") return;
    const slug = location.pathname.split("/")[1] ?? "";
    if (!slug) return;
    void manager.restore((s) => resolveSlug(slug, [s]).length > 0).catch(() => null);
  }, [mode, manager]);

  // -- actions ---------------------------------------------------------------
  const sessionFor = useCallback(
    (robotId: string): RobotSession | null => {
      if (mode === "app") return robots.find((r) => r.id === robotId)?.connection ? client.session(robotId) : null;
      return manager.session(robotId);
    },
    [mode, robots, client, manager],
  );

  const connect = useCallback(
    async (summary: RobotSummary, opts: ConnectOptions = {}): Promise<RobotSession> => {
      if (modeRef.current === "app") {
        const key = summaryKey(summary);
        await client.connect(key, opts);
        const list = await client.robots();
        setRobots(list);
        // The app may have identified the robot while connecting (key `usb:...` -> id).
        const found =
          list.find((r) => summaryKey(r) === key) ??
          list.find((r) => r.id && r.id === summary.id) ??
          list.find((r) => r.shortId && r.shortId === summary.shortId && r.connection);
        if (!found?.id) throw new RobotError("not_found", "The robot disappeared while connecting");
        return client.session(found.id);
      }
      const transport = opts.transport ?? (modeRef.current === "robotPage" ? "wifi" : summary.best);
      if (!transport) throw new RobotError("not_found", "No transport is available for this robot");
      try {
        return await manager.connect(summary, transport, { takeover: opts.takeover });
      } finally {
        void refresh();
      }
    },
    [client, manager, refresh],
  );

  const disconnect = useCallback(
    async (robotId: string) => {
      if (modeRef.current === "app") await client.disconnect(robotId);
      else await manager.session(robotId)?.close();
    },
    [client, manager],
  );

  const switchTransport = useCallback(
    async (robotId: string, transport: TransportKind | null) => {
      if (modeRef.current === "app") {
        await client.switchTransport(robotId, transport);
        return;
      }
      // Browsers have no automatic order; switching means opening that transport now.
      if (!transport) return;
      const summary = robotsRef.current.find((r) => r.id === robotId);
      if (summary) await manager.connect(summary, transport);
    },
    [client, manager],
  );

  const reconnect = useCallback(
    async (robotId: string, timeoutMs = 20_000, opts: { transport?: TransportKind } = {}): Promise<RobotSession> => {
      if (modeRef.current !== "app") return manager.reconnect(robotId, timeoutMs, opts.transport);
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const list = await client.robots().catch(() => [] as RobotSummary[]);
        const summary = list.find((r) => r.id === robotId);
        // Back when the wanted transport (any transport if none is pinned, #119) sees it
        // again and the old link is gone. A pinned transport never falls back to another one.
        const wanted = opts.transport;
        const back = wanted ? summary?.transports[wanted]?.available === true : !!summary?.best;
        if (summary && back && summary.connection === null) {
          try {
            return await connect(summary, wanted ? { transport: wanted } : {});
          } catch {
            /* still booting: retry */
          }
        }
        if (Date.now() + 1000 > deadline) throw new RobotTimeoutError("The robot did not come back in time");
        await new Promise((r) => setTimeout(r, 1000));
      }
    },
    [client, manager, connect],
  );

  const takeOver = useCallback(
    async (robotId: string): Promise<ControlInfo> => {
      try {
        return modeRef.current === "app" ? await client.takeOver(robotId) : await manager.takeOver(robotId);
      } finally {
        void refresh();
      }
    },
    [client, manager, refresh],
  );

  const value = useMemo<ConnectionValue>(
    () => ({
      mode,
      env,
      ready,
      app: mode === "app" ? app : null,
      robots,
      connect,
      disconnect,
      switchTransport,
      reconnect,
      sessionFor,
      recheckApp,
      browser: mode === "app" ? null : manager,
      refresh,
      takeOver,
    }),
    [mode, env, ready, app, robots, connect, disconnect, switchTransport, reconnect, sessionFor, recheckApp, manager, refresh, takeOver],
  );

  return <ConnectionContext.Provider value={value}>{children}</ConnectionContext.Provider>;
}

export function useConnection(): ConnectionValue {
  const v = useContext(ConnectionContext);
  if (!v) throw new Error("useConnection must be used inside <ConnectionProvider>");
  return v;
}

/**
 * The robot behind a URL slug. `robots` are all matches; `robot` is the single
 * match (`null` for 0 or several); `session` is non-null while connected.
 */
export function useRobot(slug: string): {
  robots: RobotSummary[];
  robot: RobotSummary | null;
  session: RobotSession | null;
  state: ConnectionState;
} {
  const { robots: all, sessionFor } = useConnection();
  return useMemo(() => {
    const robots = resolveSlug(slug, all);
    const robot = robots.length === 1 ? robots[0] : null;
    const session = robot?.id && robot.connection ? sessionFor(robot.id) : null;
    return { robots, robot, session, state: robot?.connection?.state ?? "disconnected" };
  }, [slug, all, sessionFor]);
}

/**
 * The controller lease of a robot (#131). `readOnly` is true while another device controls it;
 * robot subpages grey out their controls then. `takeOver()` claims the lease.
 */
export function useLease(robotId: string | null): {
  control: ControlInfo | null;
  readOnly: boolean;
  takeOver(): Promise<void>;
} {
  const { robots, takeOver } = useConnection();
  const control = (robotId ? robots.find((r) => r.id === robotId)?.control : null) ?? null;
  const take = useCallback(async () => {
    if (robotId) await takeOver(robotId);
  }, [robotId, takeOver]);
  return { control, readOnly: control?.state === "read_only", takeOver: take };
}
