// One file-system interface over the robot and over the app's local workspace
// (specs/coding-panel.md -> "file-source.ts"). Paths are always absolute robot paths
// (`/lib/foo.py`); the workspace variant strips the leading `/`.
import type { DirEntry, RobotSession } from "@xrpcode/core";
import { workspaceClient, type WorkspaceClient } from "./workspace-client";

export interface FileSource {
  readonly kind: "robot" | "workspace";
  list(path: string): Promise<DirEntry[]>;
  read(path: string): Promise<Uint8Array>;
  write(path: string, data: Uint8Array): Promise<void>;
  rename(src: string, dst: string): Promise<void>;
  remove(path: string): Promise<void>;
  mkdir(path: string): Promise<void>;
}

/** Joins a folder and a name into an absolute path. */
export function joinPath(folder: string, name: string): string {
  return (folder === "/" ? "" : folder.replace(/\/+$/, "")) + "/" + name;
}

/** Parent folder of an absolute path (`/` for top-level entries). */
export function parentOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i <= 0 ? "/" : path.slice(0, i);
}

/** Last path segment. */
export function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** Every ancestor folder of `path`, outermost first (`/a/b/c.py` -> `/a`, `/a/b`). */
export function ancestorsOf(path: string): string[] {
  const parts = path.split("/").filter(Boolean).slice(0, -1);
  return parts.map((_, i) => "/" + parts.slice(0, i + 1).join("/"));
}

/** Removes `path` and everything below it, children first (one `removeOne` per entry). */
async function removeTree(
  list: (path: string) => Promise<DirEntry[]>,
  removeOne: (path: string) => Promise<void>,
  path: string,
): Promise<void> {
  const entry = (await list(parentOf(path))).find((e) => e.name === baseName(path));
  if (entry?.type === "dir") {
    for (const child of await list(path)) await removeTree(list, removeOne, joinPath(path, child.name));
  }
  await removeOne(path);
}

/** Browser mode: talks to the robot directly. */
export class RobotFileSource implements FileSource {
  readonly kind = "robot" as const;
  constructor(private readonly session: RobotSession) {}

  list(path: string): Promise<DirEntry[]> {
    return this.session.listDir(path);
  }

  read(path: string): Promise<Uint8Array> {
    return this.session.readFile(path);
  }

  /** Creates missing parent folders first (`mkdir` is a no-op for existing ones). */
  async write(path: string, data: Uint8Array): Promise<void> {
    for (const dir of ancestorsOf(path)) await this.session.mkdir(dir);
    await this.session.writeFile(path, data);
  }

  rename(src: string, dst: string): Promise<void> {
    return this.session.rename(src, dst);
  }

  /** A folder is removed depth-first: one `remove` per child, then the folder itself. */
  remove(path: string): Promise<void> {
    return removeTree(this.session.listDir.bind(this.session), this.session.remove.bind(this.session), path);
  }

  mkdir(path: string): Promise<void> {
    return this.session.mkdir(path);
  }
}

/** App mode: talks to the local workspace folder of one robot. */
export class WorkspaceFileSource implements FileSource {
  readonly kind = "workspace" as const;
  constructor(
    private readonly robotId: string,
    private readonly client: WorkspaceClient = workspaceClient,
  ) {}

  /** `/lib/foo.py` -> `lib/foo.py`; `/` -> `""`. */
  private rel(path: string): string {
    return path.replace(/^\/+/, "");
  }

  list(path: string) {
    return this.client.list(this.robotId, this.rel(path));
  }
  read(path: string) {
    return this.client.read(this.robotId, this.rel(path));
  }
  write(path: string, data: Uint8Array) {
    return this.client.write(this.robotId, this.rel(path), data);
  }
  rename(src: string, dst: string) {
    return this.client.rename(this.robotId, this.rel(src), this.rel(dst));
  }
  /** Same depth-first removal as the robot, so the app's DELETE route only ever sees single entries. */
  remove(path: string) {
    return removeTree(
      (p) => this.list(p),
      (p) => this.client.remove(this.robotId, this.rel(p)),
      path,
    );
  }
  mkdir(path: string) {
    return this.client.mkdir(this.robotId, this.rel(path));
  }
}

/**
 * The file source the panel should use: the workspace in app mode (when the robot id is
 * known), the robot itself in browser mode, `null` when there is nothing to show.
 */
export function fileSourceFor(
  mode: string,
  robot: { robotId: string | null; session: RobotSession | null },
): FileSource | null {
  if (mode === "app" && robot.robotId) return new WorkspaceFileSource(robot.robotId);
  if (mode !== "app" && robot.session) return new RobotFileSource(robot.session);
  return null;
}
