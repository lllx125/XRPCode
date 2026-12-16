// The custom 3D model travels with the robot (#141): the GLB is stored on the robot as
// /lib/xrpcode/model.glb, and IndexedDB (`model-store`) is only a SHA-256-checked local
// cache. See specs/digital-twin.md -> robot-model-file.ts.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RobotSession } from "@xrpcode/core";
import type { CurrentRobot } from "@/site/RobotContext";
import { formatBytes, modelStore, sha256Hex } from "./model-store";
import type { TwinFile } from "./twin-file";

export const ROBOT_MODEL_DIR = "/lib/xrpcode";
export const ROBOT_MODEL_PATH = "/lib/xrpcode/model.glb";
/** Largest model file the robot stores (1 MiB). */
export const MAX_ROBOT_MODEL_BYTES = 1_048_576;
/** Flash kept free for programs and libraries (256 KiB). */
export const ROBOT_FREE_RESERVE_BYTES = 262_144;
/** Rough Bluetooth throughput, used only for time estimates. */
export const BLUETOOTH_BYTES_PER_SECOND = 6000;

/** Thrown when a file is bigger than the robot may store. */
export class RobotModelTooLargeError extends Error {
  constructor(public readonly bytes: number) {
    super(`The model (${formatBytes(bytes)}) is too large for the robot (at most ${formatBytes(MAX_ROBOT_MODEL_BYTES)}).`);
    this.name = "RobotModelTooLargeError";
  }
}

/** Thrown when the robot has no model.glb, or holds a different file than the twin expects. */
export class RobotModelMissingError extends Error {
  constructor(message = "The robot does not have this custom model.") {
    super(message);
    this.name = "RobotModelMissingError";
  }
}

/** Whole minutes (at least 1) to move `bytes` over Bluetooth, for "about <m> min" hints. */
export function bluetoothMinutes(bytes: number): number {
  return Math.max(1, Math.ceil(bytes / BLUETOOTH_BYTES_PER_SECOND / 60));
}

/** Free flash on the robot in bytes (same command shape as the Coding Panel's storage bar). */
export async function robotFreeBytes(session: RobotSession): Promise<number> {
  const res = await session.exec("import os;s=os.statvfs('/');print(s[0]*s[3])");
  const free = parseInt(res.stdout.trim(), 10);
  if (!Number.isFinite(free)) throw new Error("Could not read the robot's free space");
  return free;
}

/**
 * How many bytes a new model may take: the free flash minus a reserve, capped at 1 MiB.
 * `currentBytes` is the size of the model.glb already on the robot, which the new file replaces.
 */
export async function robotModelBudget(session: RobotSession, currentBytes = 0): Promise<number> {
  const free = await robotFreeBytes(session);
  return Math.max(0, Math.min(MAX_ROBOT_MODEL_BYTES, free + currentBytes - ROBOT_FREE_RESERVE_BYTES));
}

/** Writes the model to the robot (atomic: Connection writes `.tmp` and renames). */
export async function uploadRobotModel(
  session: RobotSession,
  bytes: Uint8Array,
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  if (bytes.length > MAX_ROBOT_MODEL_BYTES) throw new RobotModelTooLargeError(bytes.length);
  await session.mkdir("/lib");
  await session.mkdir(ROBOT_MODEL_DIR);
  await session.writeFile(ROBOT_MODEL_PATH, bytes, onProgress);
}

/** True for the error Connection throws when a file does not exist. */
function isNotFound(e: unknown): boolean {
  return (e as { code?: string } | null)?.code === "not_found" || (e instanceof Error && /not_found/.test(e.message));
}

/** Reads the model from the robot and checks it is the file the twin refers to. */
export async function downloadRobotModel(
  session: RobotSession,
  sha256: string,
  onProgress?: (done: number, total: number) => void,
): Promise<Uint8Array> {
  let bytes: Uint8Array;
  try {
    bytes = await session.readFile(ROBOT_MODEL_PATH, onProgress);
  } catch (e) {
    if (isNotFound(e)) throw new RobotModelMissingError();
    throw e;
  }
  if ((await sha256Hex(bytes)) !== sha256) throw new RobotModelMissingError("The robot holds a different model file.");
  return bytes;
}

export type RobotModelStatus = "none" | "ready" | "downloading" | "offline" | "busy" | "missing" | "too-large" | "error";

export interface RobotModelState {
  status: RobotModelStatus;
  /** The GLB bytes, when `status` is `ready`. */
  bytes: Uint8Array | null;
  /** Download progress 0..1 while `downloading`. */
  progress: number;
  error: string | null;
  /** Set when the model is usable on this computer but could not be stored on the robot. */
  notice: string | null;
  /** True while a pre-#141 model is being copied to the robot in the background. */
  saving: boolean;
  retry(): void;
}

/** Pre-#141 models already checked (or being migrated) in this page load: `robotId:sha256`. */
const migrationChecked = new Set<string>();

/**
 * Makes the twin's custom model available as bytes: from the local cache when possible,
 * else downloaded from the robot (and cached). Also copies a legacy cached model to the robot.
 */
export function useRobotModel(robot: CurrentRobot, model: TwinFile["model"]): RobotModelState {
  const { robotId, session } = robot;
  const running = !!(robot.summary?.running ?? session?.running);
  const sha = model?.sha256 ?? null;
  const key = robotId && sha ? `${robotId}:${sha}` : null;

  const [state, setState] = useState<Omit<RobotModelState, "retry">>({
    status: key ? "downloading" : "none",
    bytes: null,
    progress: 0,
    error: null,
    notice: null,
    saving: false,
  });
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  /** The key whose bytes are already in `state`, so session changes do not reload them. */
  const readyKey = useRef<string | null>(null);

  // ---- Load: cache first, else download from the robot. ----
  useEffect(() => {
    if (!key || !robotId || !sha || !model) {
      readyKey.current = null;
      setState({ status: "none", bytes: null, progress: 0, error: null, notice: null, saving: false });
      return;
    }
    if (readyKey.current === key) return; // already loaded; nothing to do
    readyKey.current = null;
    let cancelled = false;
    const set = (patch: Partial<Omit<RobotModelState, "retry">>) => !cancelled && setState((s) => ({ ...s, ...patch }));

    (async () => {
      try {
        const cached = await modelStore.getModel(robotId);
        if (cancelled) return;
        if (cached && cached.sha256 === sha) {
          readyKey.current = key;
          set({ status: "ready", bytes: cached.bytes, progress: 1, error: null });
          return;
        }
        if (!session) return set({ status: "offline", bytes: null, error: null, notice: null });
        if (running) return set({ status: "busy", bytes: null, error: null, notice: null });

        set({ status: "downloading", bytes: null, progress: 0, error: null, notice: null });
        const bytes = await downloadRobotModel(session, sha, (done, total) => set({ progress: total > 0 ? done / total : 0 }));
        if (cancelled) return;
        await modelStore.putModel(robotId, sha, bytes); // the next visit needs no robot
        if (cancelled) return;
        readyKey.current = key;
        set({ status: "ready", bytes, progress: 1 });
      } catch (e) {
        if (cancelled) return;
        if (e instanceof RobotModelMissingError) {
          set({ status: model.bytes > MAX_ROBOT_MODEL_BYTES ? "too-large" : "missing", bytes: null });
        } else {
          set({ status: "error", bytes: null, error: e instanceof Error ? e.message : String(e) });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // `model` itself is covered by `key`; `running` and `session` re-run offline/busy states.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, session, running, attempt]);

  // ---- Migration: a model imported before #141 lives only in this browser's cache. ----
  const ready = state.status === "ready";
  useEffect(() => {
    if (!ready || !key || !session || running || !model || !state.bytes) return;
    if (migrationChecked.has(key)) return; // once per page load
    migrationChecked.add(key);
    const bytes = state.bytes;
    let cancelled = false;
    (async () => {
      try {
        let current: number | null = null;
        try {
          const entries = await session.listDir(ROBOT_MODEL_DIR);
          current = entries.find((e) => e.name === "model.glb" && e.type === "file")?.size ?? null;
        } catch {
          /* /lib/xrpcode does not exist yet: the file is absent */
        }
        if (current === model.bytes) return; // the robot already has it
        const budget = await robotModelBudget(session, current ?? 0);
        if (bytes.length <= budget) {
          if (!cancelled) setState((s) => ({ ...s, saving: true }));
          await uploadRobotModel(session, bytes);
        } else if (!cancelled) {
          setState((s) => ({
            ...s,
            notice: `This custom model (${model.name}, ${formatBytes(model.bytes)}) is only on this computer: it is too large for the robot. Import it again to shrink it.`,
          }));
        }
      } catch {
        /* best effort: the model still works from the cache */
      } finally {
        if (!cancelled) setState((s) => ({ ...s, saving: false }));
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, key, session, running]);

  // Memoized (#155): consumers use the result as an effect/memo dependency.
  return useMemo(() => ({ ...state, retry }), [state, retry]);
}
