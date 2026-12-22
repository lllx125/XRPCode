// The XRP tool table shared by the MCP server and the chat bridge.
import { z, type ZodRawShape } from "zod";
import { applyTwinChanges, isValidName, parseTwin, serializeTwin, RobotBusyError, RobotError, TransportClosedError, formatSlug, shortIdFromId, type ExecResult, type RobotSession, type RobotSummary } from "@xrpcode/core";
import { HttpError } from "../errors.js";
import type { ApprovalBroker } from "./approvals.js";
import type { ChatStore } from "./chats.js";
import type { ConsoleLog } from "./console-log.js";
import type { DocsClient } from "./docs-client.js";
import { readScratch } from "./scratch.js";
import { gitCommitPush, gitStatus } from "../workspace/git.js";
import { PageBridge } from "./pages.js";
import { ToolError, resolveRobot, type ManagerPort, type WorkspacesPort } from "./robots.js";

/** Who is calling: the chat panel's chat id, or `null` for an external CLI. */
export interface ToolContext {
  /** `null`: the call comes from an agent outside the website (#180). */
  chatId: string | null;
  /** The outside agent's name, e.g. "Claude Code". */
  agent?: string;
  /** Aborted when the caller closed the request. */
  signal?: AbortSignal;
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

/** A picture; MCP returns it as an image content block. */
export class ImageResult {
  constructor(
    /** Base64, without a `data:` prefix. */
    readonly data: string,
    readonly mimeType: string,
  ) {}
}

/** What Git still needs before it can push (#191): the page's dialog asks the student for it. */
const GIT_SETUP: Record<string, string> = {
  git_identity: "Git needs the student's name and email.",
  git_auth: "GitHub needs the student to sign in.",
  gcm_missing: "Git has no way to sign in to GitHub on this computer.",
};

/** Installing the robot service over Bluetooth, joining and restarting take a while. */
const WIFI_SETUP_TIMEOUT_MS = 180_000;
const SCREENSHOT_TIMEOUT_MS = 30_000;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_EXEC_BYTES = 4 * 1024;
const MAX_SCRATCH_BYTES = 64 * 1024;
const MAX_RUN_OUTPUT = 8000;
/** `robot_wiring` is cached this long (the user edits notes in the browser, which the app never sees). */
const WIRING_TTL_MS = 5 * 60 * 1000;
const TWIN_PATH = "/lib/xrpcode/twin.json";
const BUSY_TEXT = "A program is running on the robot. Call stop_program first, or wait.";

const DISCONNECTED_TEXT = "The robot is disconnected; ask the student to reconnect it.";
/** A robot that dropped off gets this long to come back before a tool gives up (#183). */
const RECONNECT_WAIT_MS = 10_000;
const RECONNECT_POLL_MS = 250;

const vec3 = z.tuple([z.number(), z.number(), z.number()]);
const robotArg = z
  .string()
  .optional()
  .describe("Robot name, slug (name-shortid) or id; leave it out in an XRPCode chat (its own robot) or when exactly one robot is connected");

/** Robot-side failures become short texts the agent can act on. */
function toToolError(e: unknown): unknown {
  if (e instanceof ToolError) return e;
  if (e instanceof RobotBusyError) return new ToolError(BUSY_TEXT);
  if (e instanceof TransportClosedError) return new ToolError(DISCONNECTED_TEXT);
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
    private readonly chats: Pick<ChatStore, "get">,
    private readonly pages: PageBridge = new PageBridge(),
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

  /** The robot a call is about. A chat belongs to one robot (#183); other callers name any robot. */
  private async robotId(ctx: ToolContext, robot?: string): Promise<string> {
    if (ctx.chatId === null) return resolveRobot(this.manager, robot);
    const own = (await this.chats.get(ctx.chatId)).robotId;
    if (robot && resolveRobot(this.manager, robot) !== own) {
      throw new ToolError(`This chat is about ${this.label(own)}. Open the other robot's Agent tab to work with it.`);
    }
    return own;
  }

  /** Resolves the `robot` argument to an id, its connected session and a readable label. */
  private async target(ctx: ToolContext, robot?: string): Promise<{ id: string; session: RobotSession; label: string }> {
    const id = await this.robotId(ctx, robot);
    return { id, session: await this.waitForSession(id), label: this.label(id) };
  }

  /** The robot's session; a dropped connection gets a short time to come back. */
  private async waitForSession(id: string): Promise<RobotSession> {
    const deadline = Date.now() + RECONNECT_WAIT_MS;
    for (;;) {
      const session = this.manager.session(id);
      if (session) return session;
      if (Date.now() >= deadline) throw new ToolError(DISCONNECTED_TEXT);
      await new Promise((resolve) => setTimeout(resolve, RECONNECT_POLL_MS));
    }
  }

  private label(id: string): string {
    const summary = this.summary(id);
    return (summary && this.slugOf(summary)) ?? shortIdFromId(id);
  }

  private summary(id: string): RobotSummary | undefined {
    return this.manager.summaries().find((s) => s.id === id);
  }

  /** What the connection tools (#190) report: how the robot is connected now. */
  private connectionState(id: string) {
    const s = this.summary(id);
    return {
      robot: this.label(id),
      transport: s?.connection?.transport ?? null,
      state: s?.connection?.state ?? "disconnected",
      running: s?.running ?? false,
    };
  }

  private slugOf(s: RobotSummary): string | null {
    return s.name && s.shortId ? formatSlug(s.name, s.shortId) : null;
  }

  /** Throws the "stop it first" error while a program runs (the robot cannot serve file calls then). */
  private requireIdle(session: RobotSession): void {
    if (session.running) throw new ToolError(BUSY_TEXT);
  }

  /**
   * Asks the user before an `act` tool, in the chat or (outside agents) on the robot's page;
   * `stop_program` never calls this.
   */
  private approve(ctx: ToolContext, name: string, robotId: string, args: Record<string, unknown>): Promise<void> {
    const call = { name, args: { ...args, robot: this.label(robotId) } };
    if (ctx.chatId !== null) return this.approvals.check(ctx.chatId, call);
    return this.approvals.checkExternal({ robotId, agent: ctx.agent ?? "An AI agent", signal: ctx.signal }, call);
  }

  /**
   * Waits up to `waitS` seconds (default 20, max 120) for a started program and returns its
   * output so far. A program that is not finished keeps running.
   */
  private async follow(id: string, started: Promise<ExecResult>, waitS?: number): Promise<{ finished: boolean; output: string; error: string | null }> {
    // `run()` sends nothing before its first await, so no output can be missed here.
    const mark = this.consoleLog.mark(id);
    const run = started.then(
      (result) => ({ result }),
      (error: unknown) => ({ error }),
    );
    const waitMs = Math.min(Math.max(waitS ?? 20, 1), 120) * 1000;
    let timer: NodeJS.Timeout | undefined;
    const outcome = await Promise.race([run, new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), waitMs)))]);
    clearTimeout(timer);
    if (outcome && "error" in outcome) throw outcome.error;
    return {
      finished: outcome !== null,
      output: this.consoleLog.since(id, mark).slice(-MAX_RUN_OUTPUT),
      error: outcome?.result.stderr || null,
    };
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

  /** Opens the page's Commit & push dialog at the step Git is missing; always throws (nothing was pushed yet). */
  private async askGitSetup(id: string, setup: string, message: string): Promise<never> {
    if (!this.pages.isOpen(id)) {
      throw new ToolError(`${GIT_SETUP[setup]} Ask the student to open the robot's Code page on the XRPCode website and use Commit & push there.`);
    }
    await this.pages.request(id, "git_setup", { setup, message });
    throw new ToolError(
      `${GIT_SETUP[setup]} The robot's page now asks the student for it and pushes from there; wait until the student says it is done.`,
    );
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
        handler: async (a, ctx) => {
          const id = await this.robotId(ctx, a.robot);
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
        handler: async (a, ctx) => {
          const { id, session } = await this.target(ctx, a.robot);
          const hit = this.wiring.get(id);
          if (hit && Date.now() - hit.at < WIRING_TTL_MS) return hit.value;
          this.requireIdle(session);
          let value: unknown = {};
          try {
            const text = new TextDecoder().decode(await session.readFile(TWIN_PATH));
            value = JSON.parse(text); // unknown fields are passed through untouched
          } catch (e) {
            if (!(e instanceof RobotError && e.code === "not_found") && !(e instanceof SyntaxError)) throw e;
          }
          this.wiring.set(id, { at: Date.now(), value });
          return value;
        },
      },
      {
        name: "twin_update",
        kind: "act",
        description:
          "Change the robot's digital twin (what robot_wiring returns and the Robot page shows) after the wiring changes. " +
          "A motor is a motors entry on its port plus a note on the same port that says only what it does. Any other part is a note on its connector: " +
          "the part's name first, then how the student connects it, and a docs link. Leave out the battery. Positions are meters, rotations radians. " +
          "This changes the drawing only: also tell the student how to wire the robot.",
        input: {
          robot: robotArg,
          changes: z.object({
            chassis: z.enum(["standard", "none", "custom"]).optional().describe("custom needs a model the student imported"),
            remove_motors: z.array(z.string()).optional().describe("Motor ids"),
            motors: z
              .array(
                z.object({
                  id: z.string().optional().describe("Change this motor; leave out to add one"),
                  type: z.enum(["xrp-motor", "n20"]).optional(),
                  port: z.string().nullable().optional().describe("Connector id such as motor_3; null = not connected"),
                  label: z.string().max(60).optional(),
                  position: vec3.optional(),
                  rotation: vec3.optional(),
                }),
              )
              .optional()
              .describe("At most 4 motors on the robot"),
            clear_notes: z.array(z.string()).optional().describe("Connector ids"),
            notes: z
              .array(
                z.object({
                  connector: z.string().describe("Connector id: motor_l, motor_r, motor_3, motor_4, servo_1..4, rangefinder, line, qwiic_0, qwiic_1, exp_j4_1..exp_j7_20 (header pins)"),
                  text: z.string().max(500),
                  link: z.string().optional().describe("https:// URL or /docs/ path"),
                  position: vec3.optional().describe("Where the note floats; default just above its connector"),
                }),
              )
              .optional(),
          }),
        },
        handler: async (a, ctx) => {
          const { id, session } = await this.target(ctx, a.robot);
          this.requireIdle(session);
          await this.approve(ctx, "twin_update", id, a.changes);
          // Read after the approval: the student may have edited the twin while deciding.
          let text: string | null = null;
          try {
            text = new TextDecoder().decode(await session.readFile(TWIN_PATH));
          } catch (e) {
            if (!(e instanceof RobotError && e.code === "not_found")) throw e;
          }
          const old = parseTwin(text);
          let content: string;
          let twin;
          try {
            // Always newer than the old file, even when a clock is wrong: the newer copy wins.
            const updated = Math.max(Math.floor(Date.now() / 1000), old.updated + 1);
            twin = { ...applyTwinChanges(old, a.changes), updated };
            content = serializeTwin(twin);
          } catch (e) {
            throw new ToolError(e instanceof Error ? e.message : String(e));
          }
          await session.writeFile(TWIN_PATH, new TextEncoder().encode(content));
          this.wiring.set(id, { at: Date.now(), value: twin });
          // An open Robot page shows the change; without one the next visit reads the file.
          if (this.pages.isOpen(id)) await this.pages.request(id, "twin_reload").catch(() => undefined);
          return { chassis: twin.chassis, motors: twin.motors, notes: twin.notes };
        },
      },
      {
        name: "list_robot_files",
        kind: "read",
        description: "List a folder on the robot itself (not the workspace). Talks to the robot.",
        input: { robot: robotArg, path: z.string().optional().describe('Folder, default "/"') },
        handler: async (a, ctx) => {
          const { session } = await this.target(ctx, a.robot);
          this.requireIdle(session);
          return session.listDir(a.path ?? "/");
        },
      },
      {
        name: "read_robot_file",
        kind: "read",
        description: "Read a text file (up to 256 KB) from the robot itself. Prefer the workspace copy of your files; this talks to the robot.",
        input: { robot: robotArg, path: z.string().describe("Absolute path on the robot") },
        handler: async (a, ctx) => {
          const { session } = await this.target(ctx, a.robot);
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
        handler: async (a, ctx) => {
          const id = await this.robotId(ctx, a.robot);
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
        handler: async (a, ctx) => {
          const id = await this.robotId(ctx, a.robot);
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
          const { id } = await this.target(ctx, a.robot);
          await this.approve(ctx, "upload_files", id, a);
          return (await this.workspaces.workspace(id)).upload(a.paths, a.force ?? false);
        },
      },
      {
        name: "pull_files",
        kind: "act",
        description: "Copy files from the robot into the workspace (never overwrites local changes).",
        input: { robot: robotArg, paths: z.array(z.string()).optional().describe("Workspace-relative paths; default all changed files") },
        handler: async (a, ctx) => {
          const { id } = await this.target(ctx, a.robot);
          await this.approve(ctx, "pull_files", id, a);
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
          const { id, session } = await this.target(ctx, a.robot);
          await this.approve(ctx, "run_program", id, a);
          if (session.running) throw new ToolError(BUSY_TEXT);
          if (a.upload_first ?? true) {
            await this.syncOrThrow(await (await this.workspaces.workspace(id)).upload(undefined, false));
          }
          return this.follow(id, session.run(a.path, () => undefined), a.wait_s);
        },
      },
      {
        name: "run_scratch",
        kind: "act",
        description:
          "Run a test or debug program from <project folder>/.xrpcode/tmp/ on the robot (the robot MOVES) without saving it there: write the file with your file tools first (at most 64 KB). It can import the robot's files. Returns output like run_program.",
        input: {
          robot: robotArg,
          path: z.string().describe("File inside .xrpcode/tmp/, e.g. test_sensor.py"),
          wait_s: z.number().optional().describe("Default 20, max 120"),
        },
        handler: async (a, ctx) => {
          const { id, session } = await this.target(ctx, a.robot);
          this.requireIdle(session);
          const source = await readScratch(await this.workspaces.path(id), a.path, MAX_SCRATCH_BYTES);
          await this.approve(ctx, "run_scratch", id, { path: a.path, code: source });
          this.requireIdle(session); // one may have started while the user decided
          return this.follow(id, session.run(a.path, () => undefined, source), a.wait_s);
        },
      },
      {
        name: "stop_program",
        kind: "act",
        description: "Stop the program running on the robot and its motors. Always allowed.",
        input: { robot: robotArg },
        handler: async (a, ctx) => {
          // Stopping only makes the robot safer: no approval.
          await (await this.target(ctx, a.robot)).session.stop();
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
          if (Buffer.byteLength(a.code, "utf8") > MAX_EXEC_BYTES) throw new ToolError("The code is longer than 4 KB; put it in a scratch file and use run_scratch");
          const { id, session } = await this.target(ctx, a.robot);
          this.requireIdle(session);
          await this.approve(ctx, "exec_python", id, a);
          return session.exec(a.code, Math.min(Math.max(a.timeout_s ?? 10, 1), 60) * 1000);
        },
      },
      {
        name: "commit_and_push",
        kind: "act",
        description:
          "Commit every change in the robot's files (the sync directory of the linked Git repository) and push it to GitHub. Use this instead of running git push yourself. If Git needs a name or a GitHub sign-in, the robot's page asks the student.",
        input: { robot: robotArg, message: z.string().min(1).max(200).describe("Commit message") },
        handler: async (a, ctx) => {
          const id = await this.robotId(ctx, a.robot);
          const message = a.message.trim();
          if (!message) throw new ToolError("The commit message is empty.");
          await this.approve(ctx, "commit_and_push", id, { message });
          const folder = await this.workspaces.path(id);
          try {
            await gitCommitPush(folder, await this.workspaces.syncDir(id), message);
          } catch (e) {
            if (e instanceof HttpError && e.code in GIT_SETUP) return this.askGitSetup(id, e.code, message);
            throw e;
          }
          return { pushed: true, git: await gitStatus(folder) };
        },
      },
      {
        name: "current_page",
        kind: "read",
        description: "What the student is looking at: the open tab of the robot's page, the open file and the selected code. Needs the robot's page open in the browser.",
        input: { robot: robotArg },
        handler: async (a, ctx) => this.pages.request(await this.robotId(ctx, a.robot), "current_page"),
      },
      {
        name: "open_page",
        kind: "act",
        description: "Open a tab of the robot's page in the student's browser: code (optionally with a file), control (driving panel), robot (3D model and wiring), connection, agent.",
        input: {
          robot: robotArg,
          subpage: z.enum(["code", "control", "robot", "connection", "agent"]),
          file: z.string().optional().describe("Only with subpage code: robot path of the file to open, e.g. /start.py"),
        },
        handler: async (a, ctx) => {
          if (a.file && a.subpage !== "code") throw new ToolError("`file` only works with subpage code.");
          await this.pages.request(await this.robotId(ctx, a.robot), "open_page", { subpage: a.subpage, file: a.file });
          return { opened: a.subpage };
        },
      },
      {
        name: "page_screenshot",
        kind: "read",
        description: "A picture of what the student sees: the whole robot page, or only the 3D robot model (target twin; open the robot tab first).",
        input: { robot: robotArg, target: z.enum(["page", "twin"]).optional().describe("Default page") },
        handler: async (a, ctx) => {
          const id = await this.robotId(ctx, a.robot);
          const shot = await this.pages.request<{ data: string; mimeType: string }>(id, "screenshot", { target: a.target ?? "page" }, SCREENSHOT_TIMEOUT_MS);
          return new ImageResult(shot.data, shot.mimeType);
        },
      },
      {
        name: "connect",
        kind: "act",
        description: "Connect a robot the app knows (see list_robots), over the best transport or the one you name.",
        input: { robot: robotArg, transport: z.enum(["usb", "bluetooth", "wifi"]).optional().describe("Default: the best available") },
        handler: async (a, ctx) => {
          const id = await this.robotId(ctx, a.robot);
          await this.approve(ctx, "connect", id, a);
          await mgr.connect(id, { transport: a.transport });
          return this.connectionState(id);
        },
      },
      {
        name: "disconnect",
        kind: "act",
        description: "Disconnect the robot from this computer.",
        input: { robot: robotArg },
        handler: async (a, ctx) => {
          const id = await this.robotId(ctx, a.robot);
          await this.approve(ctx, "disconnect", id, a);
          await mgr.disconnect(id);
          return this.connectionState(id);
        },
      },
      {
        name: "switch_transport",
        kind: "act",
        description: "Switch the robot's connection to USB, Bluetooth or Wi-Fi and stay on it; auto goes back to the automatic choice.",
        input: { robot: robotArg, transport: z.enum(["usb", "bluetooth", "wifi", "auto"]) },
        handler: async (a, ctx) => {
          const id = await this.robotId(ctx, a.robot);
          await this.approve(ctx, "switch_transport", id, a);
          await mgr.switch(id, a.transport === "auto" ? null : a.transport);
          return this.connectionState(id);
        },
      },
      {
        name: "configure_wifi",
        kind: "act",
        description:
          "Set up Wi-Fi on the robot (connected over USB or Bluetooth) and restart it. The robot tests the network first; only 2.4 GHz networks work, enterprise networks (eduroam) do not. Leave out the password to use a network remembered in the student's browser. Do not ask for a password first: this chat is sent to the agent's provider. Needs the robot's page open.",
        input: { robot: robotArg, ssid: z.string().min(1).max(32), password: z.string().max(63).optional().describe('"" for an open network') },
        handler: async (a, ctx) => {
          const { id, session } = await this.target(ctx, a.robot);
          this.requireIdle(session);
          if (this.summary(id)?.connection?.transport === "wifi") {
            throw new ToolError("The robot is connected over Wi-Fi. Switch to USB or Bluetooth first, then set up the new network.");
          }
          const shown = { ssid: a.ssid, ...(a.password === undefined ? {} : { password: "(hidden)" }) };
          await this.approve(ctx, "configure_wifi", id, shown);
          const { ip } = await this.pages.request<{ ip: string }>(id, "configure_wifi", { ssid: a.ssid, password: a.password }, WIFI_SETUP_TIMEOUT_MS);
          return { ip, restarted: true, robot: this.connectionState(id) };
        },
      },
      {
        name: "robot_settings",
        kind: "act",
        description:
          "The robot's saved settings: name, wireless mode, Wi-Fi network. Pass name to rename the robot (1-24 lowercase letters, digits and dashes). Needs the robot's page open.",
        input: { robot: robotArg, name: z.string().optional().describe("New name") },
        handler: async (a, ctx) => {
          const { id, session } = await this.target(ctx, a.robot);
          this.requireIdle(session);
          if (a.name !== undefined) {
            if (!isValidName(a.name)) throw new ToolError("A robot name has 1-24 lowercase letters, digits and dashes.");
            await this.approve(ctx, "robot_settings", id, { name: a.name });
          }
          return this.pages.request(id, "robot_settings", { name: a.name }, 30_000);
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
