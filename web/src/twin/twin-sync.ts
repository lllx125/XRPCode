// `useTwin(robot)`: loads and saves the twin file (robot + localStorage cache).
// One read of the robot file per page visit, debounced writes, no polling
// (minimal robot rule). See specs/digital-twin.md -> twin-sync.ts.
import { useCallback, useEffect, useRef, useState } from "react";
import type { CurrentRobot } from "@/site/RobotContext";
import { onTwinReload } from "./reload";
import { emptyTwin, parseTwin, serializeTwin, type TwinFile } from "./twin-file";

export const TWIN_PATH = "/lib/xrpcode/twin.json";
export const SAVE_DEBOUNCE_MS = 2000;
const cacheKey = (robotId: string) => "xrpcode.twin." + robotId;

export type SaveState = "saved" | "pending" | "saving" | "error";

export interface UseTwin {
  twin: TwinFile;
  update(fn: (t: TwinFile) => TwinFile): void;
  saved: SaveState;
  source: "robot" | "cache";
  /** Set when the last `update` was refused (for example `TwinTooLargeError`). */
  error: string | null;
}

function readCache(robotId: string | null): TwinFile {
  if (!robotId) return emptyTwin();
  try {
    return parseTwin(localStorage.getItem(cacheKey(robotId)));
  } catch {
    return emptyTwin();
  }
}

function writeCache(robotId: string, text: string): void {
  try {
    localStorage.setItem(cacheKey(robotId), text);
  } catch {
    /* storage full or blocked: the robot copy still works */
  }
}

export function useTwin(robot: CurrentRobot): UseTwin {
  const { robotId, session, state } = robot;
  const connected = state === "connected" && session !== null;
  // The robot cannot take file writes while a program runs; Connection's summary is reactive.
  const running = robot.summary?.running ?? session?.running ?? false;

  const [twin, setTwin] = useState<TwinFile>(() => readCache(robotId));
  const [saved, setSaved] = useState<SaveState>("saved");
  const [source, setSource] = useState<"robot" | "cache">("cache");
  const [error, setError] = useState<string | null>(null);

  // Latest values for timers and async callbacks.
  const twinRef = useRef(twin);
  twinRef.current = twin;
  const dirty = useRef(false); // changes not yet on the robot
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const writing = useRef(false);
  const readFor = useRef<string | null>(null); // robot id whose file was already read this visit

  const takeRobotCopy = useRef(false); // the next read wins over the cache (the agent changed the file)
  const [reloads, setReloads] = useState(0);

  // Switching robots resets everything to that robot's cache.
  useEffect(() => {
    setTwin(readCache(robotId));
    setSaved("saved");
    setSource("cache");
    dirty.current = false;
    readFor.current = null;
  }, [robotId]);

  const flush = useCallback(async () => {
    if (!robotId || !session || writing.current || !dirty.current) return;
    writing.current = true;
    setSaved("saving");
    try {
      // Take the snapshot before the await; edits made while writing set `dirty` again.
      dirty.current = false;
      await session.writeFile(TWIN_PATH, new TextEncoder().encode(serializeTwin(twinRef.current)));
      setSaved(dirty.current ? "pending" : "saved");
    } catch {
      dirty.current = true;
      setSaved("error");
    } finally {
      writing.current = false;
    }
  }, [robotId, session]);

  // The agent changed the file on the robot (#188): read it again and drop unsaved edits.
  useEffect(
    () =>
      onTwinReload((id) => {
        if (id !== robotId) return;
        dirty.current = false;
        if (timer.current) clearTimeout(timer.current);
        setSaved("saved");
        readFor.current = null;
        takeRobotCopy.current = true;
        setReloads((n) => n + 1);
      }),
    [robotId],
  );

  // One read per robot per page visit (and per reload request), when connected and idle.
  useEffect(() => {
    if (!robotId || !session || !connected || running || readFor.current === robotId) return;
    readFor.current = robotId;
    let cancelled = false;
    (async () => {
      let remote = emptyTwin();
      try {
        remote = parseTwin(new TextDecoder().decode(await session.readFile(TWIN_PATH)));
      } catch {
        /* missing file (not_found) or read error: the cache stays authoritative */
      }
      if (cancelled) return;
      const local = twinRef.current;
      const forced = takeRobotCopy.current && remote.updated > 0; // 0: the read failed
      takeRobotCopy.current = false;
      if (forced || remote.updated > local.updated) {
        setTwin(remote);
        writeCache(robotId, JSON.stringify(remote));
        setSource("robot");
      } else if (local.updated > remote.updated) {
        // The cache is newer (edited offline): push it to the robot.
        dirty.current = true;
        setSaved("pending");
        void flush();
      } else {
        setSource("robot");
      }
    })();
    return () => {
      cancelled = true;
      // Allow a retry if the effect was torn down before the read finished.
      if (readFor.current === robotId) readFor.current = null;
    };
  }, [robotId, session, connected, running, flush, reloads]);

  // Debounced robot write, or deferred until connected and idle.
  useEffect(() => {
    if (!dirty.current || saved === "saving" || saved === "error") return;
    if (!connected || running) {
      if (saved !== "pending") setSaved("pending");
      return;
    }
    // Every change (or becoming connected/idle) restarts the debounce.
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_DEBOUNCE_MS);
    return () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [twin, connected, running, saved, flush]);

  const update = useCallback(
    (fn: (t: TwinFile) => TwinFile) => {
      if (!robotId) return; // read-only without a robot id
      const next = { ...fn(twinRef.current), updated: Math.floor(Date.now() / 1000) };
      let text: string;
      try {
        text = serializeTwin(next); // also enforces the 8 KB limit before anything is stored
      } catch (e) {
        setError(e instanceof Error && e.name === "TwinTooLargeError" ? "Too many notes" : String(e));
        return;
      }
      setError(null);
      twinRef.current = next;
      writeCache(robotId, text);
      dirty.current = true;
      setTwin(next);
      setSaved("pending");
    },
    [robotId],
  );

  return { twin, update, saved, source, error };
}
