// Shared ports and helpers of the Agent module: the minimal views of the
// Connection and Coding Panel managers that Agent uses, and robot selection.
import { resolveSlug, type FileStatus, type RobotSession, type RobotSummary, type SyncResult, type TransportKind } from "@xrpcode/core";

/** An error whose message is returned to the agent as the tool's error text (`isError: true`). */
export class ToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolError";
  }
}

/** What Agent needs from the app's `ConnectionManager` (`app/src/connection/manager.ts`). */
export interface ManagerPort {
  summaries(): RobotSummary[];
  /** The connected robot's stable session, `null` when it is not connected. */
  session(robotId: string): RobotSession | null;
  /** Connects (over the best transport unless one is named). `key` is the robot id. */
  connect(key: string, opts?: { transport?: TransportKind }): Promise<unknown>;
  disconnect(robotId: string): Promise<void>;
  /** Pins a transport and switches to it; `null` = automatic. */
  switch(robotId: string, transport: TransportKind | null): Promise<RobotSummary>;
  /** Fires once per robot when its session object is first created. */
  onSession(cb: (robotId: string, session: RobotSession) => void): () => void;
}

/** What Agent needs from one `Workspace` of Coding Panel. */
export interface WorkspacePort {
  status(refresh?: boolean): Promise<FileStatus[]>;
  pull(paths?: string[]): Promise<SyncResult>;
  upload(paths?: string[], force?: boolean): Promise<SyncResult>;
}

/** What Agent needs from `WorkspaceManager`. */
export interface WorkspacesPort {
  workspace(robotId: string): Promise<WorkspacePort>;
  /** The linked project folder, i.e. the repo root (default folder created if missing). */
  path(robotId: string): Promise<string>;
  /** The sync directory: `join(path, syncRoot)`, whose files are the robot's files. */
  syncDir(robotId: string): Promise<string>;
  /** The link: folder, sync root and whether other robots share it. */
  info(robotId: string): Promise<{ path: string; syncRoot: string }>;
}

const ROBOT_ID = /^[0-9a-f]{16}$/;

/** `name-shortid` label used when listing ambiguous robots. */
function label(s: RobotSummary): string {
  return `${s.name ?? "unnamed"}-${s.shortId ?? "?"}`;
}

/**
 * Turns the optional `robot` tool argument into a robot id.
 *
 * - Missing: the only connected robot, else a `ToolError`.
 * - A 16-hex id, a slug (`alice-0c85e`) or a bare name; exactly one match is required.
 */
export function resolveRobot(manager: Pick<ManagerPort, "summaries">, robot?: string): string {
  const summaries = manager.summaries();
  if (robot === undefined || robot === "") {
    const connected = summaries.filter((s) => s.connection && s.id);
    if (connected.length === 1) return connected[0].id!;
    if (connected.length === 0) throw new ToolError("No robot is connected");
    throw new ToolError(
      `Several robots are connected; pass robot=<name or slug>. Connected: ${connected.map(label).join(", ")}`,
    );
  }
  if (ROBOT_ID.test(robot)) return robot;
  const matches = resolveSlug(robot, summaries).filter((s) => s.id);
  if (matches.length === 1) return matches[0].id!;
  if (matches.length === 0) throw new ToolError(`No robot matches "${robot}"`);
  throw new ToolError(`"${robot}" matches several robots: ${matches.map(label).join(", ")}; pass the full slug`);
}
