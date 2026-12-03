// Client for the local app's `/api/workspace` routes
// (specs/coding-panel.md -> "workspace-client.ts").
// All calls go through Connection's `appRequest`/`appSocket`, so errors arrive as
// `RobotError` / `RobotBusyError` and sockets reconnect the same way everywhere.
import type { DirEntry, FileStatus, SyncResult, WorkspaceEvent } from "@xrpcode/core";
import { appRequest, appSocket } from "@/connection/app-client";

const base = (robotId: string) => `/api/workspace/${encodeURIComponent(robotId)}`;
const q = (path: string) => `path=${encodeURIComponent(path)}`;

export class WorkspaceClient {
  /** Folder of the robot's workspace and whether its robot is connected. */
  info(robotId: string): Promise<{ path: string; robotConnected: boolean }> {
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
  pull(robotId: string, paths?: string[]): Promise<SyncResult> {
    return appRequest(`${base(robotId)}/pull`, { method: "POST", json: { paths } });
  }

  /** Copies workspace -> robot; `force` overwrites a robot copy that changed meanwhile. */
  upload(robotId: string, paths?: string[], force = false): Promise<SyncResult> {
    return appRequest(`${base(robotId)}/upload`, { method: "POST", json: { paths, force } });
  }

  /** Asks the app to show the workspace folder in the OS file manager. */
  async openFolder(robotId: string): Promise<void> {
    await appRequest(`${base(robotId)}/open-folder`, { method: "POST" });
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
