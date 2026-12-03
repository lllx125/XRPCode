// The XRP tool table shared by the MCP server and the chat bridge.
import { z, type ZodRawShape } from "zod";
import { RobotBusyError, RobotError, formatSlug, type RobotSession, type RobotSummary } from "@xrpcode/core";
import { HttpError } from "../errors.js";
import type { ApprovalBroker } from "./approvals.js";
import type { ConsoleLog } from "./console-log.js";
import type { DocsClient } from "./docs-client.js";
import { ToolError, resolveRobot, type ManagerPort, type WorkspacesPort } from "./robots.js";

/** Who is calling: the chat panel's chat id, or `null` for an external CLI. */
export interface ToolContext {
  chatId: string | null;
}

export interface ToolDef {
  name: string;
  /** `read`: changes nothing on the robot; `act`: changes robot files or moves it. */
  kind: "read" | "act";
  description: string;
  input: ZodRawShape;
  /** Result is JSON-serializable (a string is returned as is). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handler(args: any, ctx: ToolContext): Promise<unknown>;
}

const MAX_FILE_BYTES = 256 * 1024;
const MAX_EXEC_BYTES = 4 * 1024;
const MAX_RUN_OUTPUT = 8000;
/** `robot_wiring` is cached this long (the user edits notes in the browser, which the app never sees). */
const WIRING_TTL_MS = 5 * 60 * 1000;
const BUSY_TEXT = "A program is running on the robot. Call stop_program first, or wait.";

const robotArg = z.string().optional().describe("Robot name, slug (name-shortid) or id; optional when exactly one robot is connected");

/** Robot-side failures become short texts the agent can act on. */
function toToolError(e: unknown): unknown {
  if (e instanceof ToolError) return e;
  if (e instanceof RobotBusyError) return new ToolError(BUSY_TEXT);
  if (e instanceof RobotError) return new ToolError(`Robot error (${e.code}): ${e.message}`);
  if (e instanceof HttpError) return new ToolError(e.message);
  return e;
}

export class XrpTools {
  readonly TOOLS: ToolDef[];
  private readonly wiring = new Map<string, { at: number; value: unknown }>();

  constructor(
    private readonly manager: ManagerPort,
    private readonly workspaces: WorkspacesPort,
    private readonly consoleLog: ConsoleLog,
    private readonly docs: DocsClient,
    private readonly approvals: ApprovalBroker,
  ) {
    const defs = this.defs();
    // Every handler's robot errors are mapped once, here.
    this.TOOLS = defs.map((d) => ({
      ...d,
      handler: async (args, ctx) => {
        try {
          return await d.handler(args ?? {}, ctx);
        } catch (e) {
          throw toToolError(e);
        }
      },
    }));
  }

  /** Looks a tool up by name. */
  find(name: string): ToolDef | undefined {
    return this.TOOLS.find((t) => t.name === name);
  }

  // -- helpers -------------------------------------------------------------

  /** Resolves the `robot` argument to an id, its connected session and a readable label. */
  private target(robot?: string): { id: string; session: RobotSession; label: string } {
    const id = resolveRobot(this.manager, robot);
    const summary = this.summary(id);
    const label = summary ? this.slugOf(summary) ?? id : id;
    const session = this.manager.session(id);
    if (!session) throw new ToolError(`Robot ${label} is not connected`);
    return { id, session, label };
  }

  private summary(id: string): RobotSummary | undefined {
    return this.manager.summaries().find((s) => s.id === id);
  }

  private slugOf(s: RobotSummary): string | null {
    return s.name && s.shortId ? formatSlug(s.name, s.shortId) : null;
  }

  /** Throws the "stop it first" error while a program runs (the robot cannot serve file calls then). */
  private requireIdle(session: RobotSession): void {
    if (session.running) throw new ToolError(BUSY_TEXT);
  }

  /** Asks the user (chat panel only) before an `act` tool; `stop_program` never calls this. */
  private approve(ctx: ToolContext, name: string, label: string, args: Record<string, unknown>): Promise<void> {
    return this.approvals.check(ctx.chatId, { name, args: { ...args, robot: label } });
  }

  private async syncOrThrow(
    result: { conflicts: string[]; errors: Record<string, string> },
  ): Promise<void> {
    if (result.conflicts.length > 0) {
      throw new ToolError(
        `These files changed on the robot and in the workspace: ${result.conflicts.join(", ")}. Ask the user which version to keep.`,
      );
    }
    const failed = Object.entries(result.errors);
    if (failed.length > 0) throw new ToolError(`Upload failed: ${failed.map(([p, m]) => `${p}: ${m}`).join("; ")}`);
  }

  // -- the table -----------------------------------------------------------

  private defs(): ToolDef[] {
    const mgr = this.manager;
    return [
      {
        name: "list_robots",
        kind: "read",
        description: "List the XRP robots the app knows, with connection state. Does not talk to any robot.",
        input: {},
        handler: async () =>
          mgr.summaries().map((s) => ({
            id: s.id,
            name: s.name,
            slug: this.slugOf(s),
            model: s.model,
            transport: s.connection?.transport ?? null,
            state: s.connection?.state ?? "disconnected",
            running: s.running,
          })),
      },
      {
        name: "robot_status",
        kind: "read",
        description:
          "Connection summary, cached robot info (name, model, firmware, XRPLib version) and the workspace folder. Set refresh=true to re-read the info from the robot (slow).",
        input: { robot: robotArg, refresh: z.boolean().optional().describe("Re-read info from the robot (default false)") },
        handler: async (a) => {
          const id = resolveRobot(mgr, a.robot);
          const session = mgr.session(id);
          let info: unknown = null;
          if (session) info = a.refresh ? await session.refreshInfo() : await session.info();
          return { summary: this.summary(id) ?? null, info, workspace: await this.workspaces.path(id) };
        },
      },
      {
        name: "robot_wiring",
        kind: "read",
        description:
          "What the user wrote about the robot's wiring: notes per connector, motors and ports (from /lib/xrpcode/twin.json on the robot). Read this before writing code that uses motors, servos or sensors. Returns {} when nothing was saved.",
        input: { robot: robotArg },
        handler: async (a) => {
          const { id, session } = this.target(a.robot);
          const hit = this.wiring.get(id);
          if (hit && Date.now() - hit.at < WIRING_TTL_MS) return hit.value;
          this.requireIdle(session);
          let value: unknown = {};
          try {
            const text = new TextDecoder().decode(await session.readFile("/lib/xrpcode/twin.json"));
            value = JSON.parse(text); // unknown fields are passed through untouched
          } catch (e) {
            if (!(e instanceof RobotError && e.code === "not_found") && !(e instanceof SyntaxError)) throw e;
          }
          this.wiring.set(id, { at: Date.now(), value });
          return value;
        },
      },
      {
        name: "list_robot_files",
        kind: "read",
        description: "List a folder on the robot itself (not the workspace). Talks to the robot.",
        input: { robot: robotArg, path: z.string().optional().describe('Folder, default "/"') },
        handler: async (a) => {
          const { session } = this.target(a.robot);
          this.requireIdle(session);
          return session.listDir(a.path ?? "/");
        },
      },
      {
        name: "read_robot_file",
        kind: "read",
        description: "Read a text file (up to 256 KB) from the robot itself. Prefer the workspace copy of your files; this talks to the robot.",
        input: { robot: robotArg, path: z.string().describe("Absolute path on the robot") },
        handler: async (a) => {
          const { session } = this.target(a.robot);
          this.requireIdle(session);
          const bytes = await session.readFile(a.path);
          if (bytes.length > MAX_FILE_BYTES) throw new ToolError(`${a.path} is larger than 256 KB`);
          try {
            return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
          } catch {
            throw new ToolError(`${a.path} is a binary file`);
          }
        },
      },
      {
        name: "workspace_status",
        kind: "read",
        description:
          "The robot's linked project folder (`path`), its sync root (`syncRoot`, relative to `path`; only files under it are robot files) and the absolute sync directory (`syncDir`), plus the sync state of every file (paths relative to syncDir): synced, local_changed, robot_changed, conflict, local_only, robot_only. refresh=true scans the robot first.",
        input: { robot: robotArg, refresh: z.boolean().optional().describe("Scan the robot first (default false)") },
        handler: async (a) => {
          const id = resolveRobot(mgr, a.robot);
          const ws = await this.workspaces.workspace(id);
          const info = await this.workspaces.info(id);
          return { path: info.path, syncRoot: info.syncRoot, syncDir: await this.workspaces.syncDir(id), files: await ws.status(a.refresh ?? false) };
        },
      },
      {
        name: "read_console",
        kind: "read",
        description: "Recent console output of the robot (print() output and errors), from the app's buffer. Does not talk to the robot.",
        input: { robot: robotArg, max_bytes: z.number().int().optional().describe("Default 4000, at most 65536") },
        handler: async (a) => {
          const id = resolveRobot(mgr, a.robot);
          return this.consoleLog.tail(id, Math.min(Math.max(a.max_bytes ?? 4000, 1), 65536));
        },
      },
      {
        name: "upload_files",
        kind: "act",
        description:
          "Copy changed workspace files to the robot (all changed files, or only `paths`). Files that also changed on the robot are reported as conflicts and not overwritten unless force=true.",
        input: {
          robot: robotArg,
          paths: z.array(z.string()).optional().describe("Workspace-relative paths; default all changed files"),
          force: z.boolean().optional().describe("Overwrite robot files that changed too (default false)"),
        },
        handler: async (a, ctx) => {
          const { id, label } = this.target(a.robot);
          await this.approve(ctx, "upload_files", label, a);
          return (await this.workspaces.workspace(id)).upload(a.paths, a.force ?? false);
        },
      },
      {
        name: "pull_files",
        kind: "act",
        description: "Copy files from the robot into the workspace (never overwrites local changes).",
        input: { robot: robotArg, paths: z.array(z.string()).optional().describe("Workspace-relative paths; default all changed files") },
        handler: async (a, ctx) => {
          const { id, label } = this.target(a.robot);
          await this.approve(ctx, "pull_files", label, a);
          return (await this.workspaces.workspace(id)).pull(a.paths);
        },
      },
      {
        name: "run_program",
        kind: "act",
        description:
          "Run a Python file on the robot (the robot MOVES). Uploads changed workspace files first unless upload_first=false. Waits up to wait_s seconds (default 20, max 120) and returns the output; a program that is still running keeps running: use read_console and stop_program.",
        input: {
          robot: robotArg,
          path: z.string().describe("Path on the robot, e.g. /main.py"),
          upload_first: z.boolean().optional().describe("Default true"),
          wait_s: z.number().optional().describe("Default 20, max 120"),
        },
        handler: async (a, ctx) => {
          const { id, session, label } = this.target(a.robot);
          await this.approve(ctx, "run_program", label, a);
          if (session.running) throw new ToolError(BUSY_TEXT);
          if (a.upload_first ?? true) {
            await this.syncOrThrow(await (await this.workspaces.workspace(id)).upload(undefined, false));
          }
          const mark = this.consoleLog.mark(id);
          // Not awaited: output reaches the console log while the program runs.
          const run = session.run(a.path, () => undefined).then(
            (result) => ({ result }),
            (error: unknown) => ({ error }),
          );
          const waitMs = Math.min(Math.max(a.wait_s ?? 20, 1), 120) * 1000;
          let timer: NodeJS.Timeout | undefined;
          const outcome = await Promise.race([
            run,
            new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), waitMs))),
          ]);
          clearTimeout(timer);
          if (outcome === null) {
            return { finished: false, output: this.consoleLog.since(id, mark).slice(-MAX_RUN_OUTPUT), error: null };
          }
          if ("error" in outcome) throw outcome.error;
          return {
            finished: true,
            output: this.consoleLog.since(id, mark).slice(-MAX_RUN_OUTPUT),
            error: outcome.result.stderr || null,
          };
        },
      },
      {
        name: "stop_program",
        kind: "act",
        description: "Stop the program running on the robot and its motors. Always allowed.",
        input: { robot: robotArg },
        handler: async (a) => {
          // Stopping only makes the robot safer: no approval.
          await this.target(a.robot).session.stop();
          return { stopped: true };
        },
      },
      {
        name: "exec_python",
        kind: "act",
        description:
          "Run a short Python snippet (at most 4 KB) on the robot's REPL and return stdout/stderr, e.g. to read a sensor. Not while a program runs.",
        input: {
          robot: robotArg,
          code: z.string().describe("MicroPython code"),
          timeout_s: z.number().optional().describe("Default 10"),
        },
        handler: async (a, ctx) => {
          if (Buffer.byteLength(a.code, "utf8") > MAX_EXEC_BYTES) throw new ToolError("The code is longer than 4 KB; put it in a file and use run_program");
          const { session, label } = this.target(a.robot);
          this.requireIdle(session);
          await this.approve(ctx, "exec_python", label, a);
          return session.exec(a.code, Math.min(Math.max(a.timeout_s ?? 10, 1), 60) * 1000);
        },
      },
      {
        name: "docs_index",
        kind: "read",
        description: "The list of XRPCode documentation pages (llms.txt).",
        input: {},
        handler: () => this.docs.index(),
      },
      {
        name: "docs_search",
        kind: "read",
        description: "Search the XRPCode documentation (XRPLib, the website, the app). Returns titles, URLs and snippets.",
        input: { query: z.string() },
        handler: (a) => this.docs.search(a.query),
      },
      {
        name: "docs_read",
        kind: "read",
        description: "Read one documentation page as markdown (path like connection/index, or a URL from docs_search).",
        input: { path: z.string() },
        handler: (a) => this.docs.read(a.path),
      },
    ];
  }
}
