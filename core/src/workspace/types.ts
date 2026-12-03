/**
 * Shared types and the sync-state rule of the local workspace mirror
 * (see `specs/coding-panel.md` -> "core/src/workspace/types.ts").
 *
 * Used by the local app (which computes the states) and the website (which shows
 * them). Pure TypeScript, no DOM and no Node built-ins.
 */

/**
 * How one file of the workspace relates to the robot's copy.
 *
 * - `synced`: both sides have the same content.
 * - `local_changed`: only the local copy changed since the last sync.
 * - `robot_changed`: only the robot's copy changed since the last sync.
 * - `conflict`: both changed (or they differ and there is no common base).
 * - `local_only` / `robot_only`: the file exists on one side only.
 * - `unknown`: the robot has not been scanned yet.
 */
export type SyncState =
  | "synced"
  | "local_changed"
  | "robot_changed"
  | "conflict"
  | "local_only"
  | "robot_only"
  | "unknown";

/**
 * Computes the sync state of one file from content hashes.
 *
 * @param local  hash of the local file, `null` when it does not exist locally
 * @param robot  hash of the robot's file, `null` when it does not exist on the robot,
 *               `undefined` when the robot has not been scanned yet
 * @param base   hash both sides had at the last sync, `null` when never synced
 */
export function syncState(local: string | null, robot: string | null | undefined, base: string | null): SyncState {
  if (robot === undefined) return "unknown";
  if (local === null && robot === null) return "synced"; // nothing anywhere: nothing to do
  if (local === null) return "robot_only";
  if (robot === null) return "local_only";
  if (local === robot) return "synced";
  // Both exist and differ: whoever still equals the base did not change.
  if (base !== null && robot === base) return "local_changed";
  if (base !== null && local === base) return "robot_changed";
  return "conflict";
}

/** One row of the file tree's status badges. Sizes are in bytes, `null` when missing. */
export interface FileStatus {
  /** Workspace-relative path (`lib/foo.py`). */
  path: string;
  state: SyncState;
  localSize: number | null;
  robotSize: number | null;
}

/** Result of a pull or upload: what was done, what needs a decision, what failed. */
export interface SyncResult {
  done: string[];
  conflicts: string[];
  /** path -> error message */
  errors: Record<string, string>;
}

/**
 * The project folder a robot is linked to (issue #31).
 * The robot's `/` maps to `join(path, syncRoot)`, the "sync directory".
 */
export interface WorkspaceInfo {
  /** Absolute path of the linked folder (typically a Git repository root). */
  path: string;
  /** POSIX path relative to `path` whose content is the robot's files; `"."` = the whole folder. */
  syncRoot: string;
  /** True when `path` is the default folder `workspacesDir()/<slug>` the app created. */
  isDefault: boolean;
  robotConnected: boolean;
  /** Ids of the other robots linked to the same folder. */
  sharedWith: string[];
}

/** Pushed by the app over the workspace WebSocket. */
export type WorkspaceEvent =
  | { type: "changed"; paths: string[] }
  | { type: "status"; files: FileStatus[] }
  | { type: "linked"; info: WorkspaceInfo };
