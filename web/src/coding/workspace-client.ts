// Client for the local app's `/api/workspace` routes
// (specs/coding-panel.md -> "workspace-client.ts").
// All calls go through Connection's `appRequest`/`appSocket`, so errors arrive as
// `RobotError` / `RobotBusyError` and sockets reconnect the same way everywhere.
import type { DirEntry, FileStatus, GitStatus, SyncResult, WorkspaceEvent, WorkspaceInfo } from "@xrpcode/core";
import { appRequest, appSocket } from "@/connection/app-client";

const base = (robotId: string) => `/api/workspace/${encodeURIComponent(robotId)}`;
const q = (path: string) => `path=${encodeURIComponent(path)}`;

export class WorkspaceClient {
  /** Linked folder, sync root, whether it is the default folder, and the robots sharing it. */
  info(robotId: string): Promise<WorkspaceInfo> {
    return appRequest(base(robotId));
  }

  /** Lists a local folder (`path` is workspace-relative, `""` = root). */
  list(robotId: string, path: string): Promise<DirEntry[]> {
    return appRequest(`${base(robotId)}/files?${q(path)}`);
  }

  async read(robotId: string, path: string): Promise<Uint8Array> {
    return appRequest<Uint8Array>(`${base(robotId)}/file?${q(path)}`);
  }

  async write(robotId: string, path: string, data: Uint8Array): Promise<void> {
    await appRequest(`${base(robotId)}/file?${q(path)}`, { method: "PUT", body: data as BodyInit });
  }

  async remove(robotId: string, path: string): Promise<void> {
    await appRequest(`${base(robotId)}/file?${q(path)}`, { method: "DELETE" });
  }

  async rename(robotId: string, src: string, dst: string): Promise<void> {
    await appRequest(`${base(robotId)}/rename`, { method: "POST", json: { src, dst } });
  }

  async mkdir(robotId: string, path: string): Promise<void> {
    await appRequest(`${base(robotId)}/mkdir`, { method: "POST", json: { path } });
  }

  /** Sync state of every file; `refresh` first scans the robot (hashes on the robot). */
  status(robotId: string, refresh = false): Promise<FileStatus[]> {
    return appRequest(`${base(robotId)}/status?refresh=${refresh ? 1 : 0}`);
  }

  /** Copies robot -> workspace (all `robot_changed` / `robot_only` files when `paths` is omitted). */
  pull(robotId: string, paths?: string[], force = false): Promise<SyncResult> {
    return appRequest(`${base(robotId)}/pull`, { method: "POST", json: { paths, force } });
  }

  /** Deletes files on the robot only (never locally); explicit user action. */
  deleteOnRobot(robotId: string, paths: string[]): Promise<SyncResult> {
    return appRequest(`${base(robotId)}/delete-on-robot`, { method: "POST", json: { paths } });
  }

  /** Links the robot to another project folder (never syncs by itself). */
  link(robotId: string, opts: { path: string; syncRoot?: string; create?: boolean }): Promise<WorkspaceInfo> {
    const { path, syncRoot = ".", create = false } = opts;
    return appRequest(`${base(robotId)}/link`, { method: "POST", json: { path, syncRoot, create } });
  }

  /** The app's native folder chooser; `null` when the user cancels. */
  async pickFolder(): Promise<string | null> {
    const r = await appRequest<{ path: string | null }>("/api/workspace/pick-folder", { method: "POST" });
    return r?.path ?? null;
  }

  /** Copies workspace -> robot; `force` overwrites a robot copy that changed meanwhile. */
  upload(robotId: string, paths?: string[], force = false): Promise<SyncResult> {
    return appRequest(`${base(robotId)}/upload`, { method: "POST", json: { paths, force } });
  }

  /** Asks the app to show the workspace folder in the OS file manager. */
  async openFolder(robotId: string): Promise<void> {
    await appRequest(`${base(robotId)}/open-folder`, { method: "POST" });
  }

  /** Git state of the linked folder (no network access). */
  gitStatus(robotId: string): Promise<GitStatus> {
    return appRequest(`${base(robotId)}/git`);
  }

  /** `git pull --ff-only` in the linked folder; resolves to the new status. */
  gitPull(robotId: string): Promise<GitStatus> {
    return appRequest(`${base(robotId)}/git/pull`, { method: "POST" });
  }

  /** Commits the sync directory and pushes; resolves to the new status. */
  gitPush(robotId: string, message: string): Promise<GitStatus> {
    return appRequest(`${base(robotId)}/git/push`, { method: "POST", json: { message } });
  }

  /** Clones a repository into `parent`; resolves to the new folder's path. */
  async gitClone(url: string, parent: string): Promise<string> {
    const r = await appRequest<{ path: string }>("/api/workspace/git/clone", { method: "POST", json: { url, parent } });
    return r.path;
  }

  /** Live events (files changed on disk by an agent, new statuses). Returns the unsubscribe function. */
  subscribe(robotId: string, cb: (e: WorkspaceEvent) => void): () => void {
    const socket = appSocket(`${base(robotId)}/events`, {
      onMessage(data: string | ArrayBuffer | Uint8Array) {
        try {
          cb(JSON.parse(typeof data === "string" ? data : new TextDecoder().decode(data)) as WorkspaceEvent);
        } catch {
          /* ignore a malformed frame */
        }
      },
    });
    return () => socket.close();
  }
}

/** Shared instance (the client holds no state). */
export const workspaceClient = new WorkspaceClient();
