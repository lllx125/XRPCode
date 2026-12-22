import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReplRobotSession, type RobotSession, type RobotSummary, type SyncResult } from "@xrpcode/core";
import { FakeRobot } from "../../core/connection/fake-robot";
import { ApprovalBroker } from "../../../app/src/agent/approvals";
import { ConsoleLog } from "../../../app/src/agent/console-log";
import { ToolError } from "../../../app/src/agent/robots";
import { ImageResult, XrpTools } from "../../../app/src/agent/tools";
import { PageBridge } from "../../../app/src/agent/pages";
import { HttpError } from "../../../app/src/errors";
import { ChatStore } from "../../../app/src/agent/chats";

const git = vi.hoisted(() => ({ gitCommitPush: vi.fn(async () => undefined), gitStatus: vi.fn(async () => ({ isRepo: true })) }));
vi.mock("../../../app/src/workspace/git", () => git);

const ID = "00000000000a1b2c";

/** Everything a tools test needs: a FakeRobot behind a session, fake manager/workspace/docs. */
async function setup(files: Record<string, string> = {}, folder = "/tmp/ws") {
  const fake = new FakeRobot({ files });
  await fake.transport.open();
  const session = new ReplRobotSession(fake.transport);

  const summary: RobotSummary = {
    id: ID,
    shortId: "a1b2c",
    name: "alice",
    model: "XRP",
    transports: {},
    best: "usb",
    connection: { transport: "usb", pinned: false, state: "connected" },
    running: false,
    lastSeen: 1,
  };
  // Like the app's ManagedSession, forward the output of every run() to `onRunOutput`.
  const runListeners: ((d: Uint8Array) => void)[] = [];
  const realRun = session.run.bind(session);
  session.run = (path, onOutput, source) =>
    realRun(
      path,
      (d) => {
        runListeners.forEach((l) => l(d));
        onOutput(d);
      },
      source,
    );
  (session as unknown as { onRunOutput: unknown }).onRunOutput = (cb: (d: Uint8Array) => void) => runListeners.push(cb);
  const listeners: ((id: string, s: RobotSession) => void)[] = [];
  const manager = {
    summaries: () => [summary],
    session: () => session as RobotSession,
    connect: vi.fn(async () => undefined),
    disconnect: vi.fn(async () => undefined),
    switch: vi.fn(async () => summary),
    onSession: (cb: (id: string, s: RobotSession) => void) => {
      listeners.push(cb);
      return () => undefined;
    },
  };
  // The console log subscribes once per session, as the real manager announces it.
  const consoleLog = new ConsoleLog(manager);
  listeners.forEach((l) => l(ID, session));

  const uploads: unknown[][] = [];
  let uploadResult: SyncResult = { done: [], conflicts: [], errors: {} };
  const workspaces = {
    path: async () => folder,
    syncDir: async () => "/tmp/ws/robot",
    info: async () => ({ path: "/tmp/ws", syncRoot: "robot" }),
    workspace: async () => ({
      status: async () => [],
      pull: async () => ({ done: [], conflicts: [], errors: {} }),
      upload: async (...a: unknown[]) => (uploads.push(a), uploadResult),
    }),
  };
  const docs = { index: vi.fn(async () => "index"), search: vi.fn(async () => []), read: vi.fn(async () => "page") };
  const dir = mkdtempSync(join(tmpdir(), "tools-"));
  const store = new ChatStore(dir);
  // Calls without a chat ask on the robot's page (#180); this page allows everything at once.
  const approvals: ApprovalBroker = new ApprovalBroker(store, {
    isOpen: () => true,
    showApprovals: (_id, [first]) => void (first && approvals.resolve(first.requestId, "accept")),
  });
  const pages = new PageBridge();
  const tools = new XrpTools(manager, workspaces, consoleLog, docs as never, approvals, store, pages);
  return { summary, approvals, pages, manager, store, fake, session, tools, uploads, setUpload: (r: SyncResult) => (uploadResult = r), dir };
}

let cleanup: string[] = [];
afterEach(() => {
  cleanup.forEach((d) => rmSync(d, { recursive: true, force: true }));
  cleanup = [];
});
beforeEach(() => void 0);

const call = (t: XrpTools, name: string, args: unknown = {}) => t.find(name)!.handler(args, { chatId: null });

describe("XrpTools", () => {
  it("list_robots and robot_status cause no robot traffic", async () => {
    const s = await setup();
    cleanup.push(s.dir);
    // The real session has its info cached from the connection handshake; fill the cache here.
    await s.session.refreshInfo();
    const before = s.fake.commands.length;
    await call(s.tools, "list_robots");
    await call(s.tools, "robot_status");
    expect(s.fake.commands.length).toBe(before);
    await call(s.tools, "robot_status", { refresh: true });
    expect(s.fake.commands.length).toBeGreaterThan(before);
  });

  it("run_program uploads first and returns the output of a finishing program", async () => {
    const s = await setup();
    cleanup.push(s.dir);
    s.fake.setProgram("/main.py", FakeRobot.programPrinting(["a", "b", "c"], 5));
    const r = (await call(s.tools, "run_program", { path: "/main.py", wait_s: 10 })) as { finished: boolean; output: string };
    expect(s.uploads).toHaveLength(1);
    expect(r.finished).toBe(true);
    expect(r.output).toContain("a");
    expect(r.output).toContain("c");
  });

  it("a program that does not end returns finished: false and stop_program stops it", async () => {
    const s = await setup();
    cleanup.push(s.dir);
    s.fake.setProgram("/loop.py", FakeRobot.programLoop({ intervalMs: 10 }));
    const r = (await call(s.tools, "run_program", { path: "/loop.py", wait_s: 1 })) as { finished: boolean; output: string };
    expect(r.finished).toBe(false);
    expect(r.output).toContain("tick");
    expect(s.session.running).toBe(true);
    await call(s.tools, "stop_program");
    expect(s.session.running).toBe(false);
  });

  it("upload conflicts stop run_program before the robot runs anything", async () => {
    const s = await setup();
    cleanup.push(s.dir);
    s.setUpload({ done: [], conflicts: ["/a.py"], errors: {} });
    await expect(call(s.tools, "run_program", { path: "/a.py" })).rejects.toThrow(/\/a\.py/);
    expect(s.fake.commands).toEqual([]);
  });

  it("read_robot_file while a program runs mentions stop_program", async () => {
    const s = await setup({ "/x.py": "1" });
    cleanup.push(s.dir);
    s.fake.setProgram("/loop.py", FakeRobot.programLoop({ intervalMs: 10 }));
    await call(s.tools, "run_program", { path: "/loop.py", wait_s: 1 });
    await expect(call(s.tools, "read_robot_file", { path: "/x.py" })).rejects.toThrow(/stop_program/);
    await call(s.tools, "stop_program");
  });

  it("run_scratch runs a scratch file without writing it to the robot (#186)", async () => {
    const folder = mkdtempSync(join(tmpdir(), "scratch-"));
    const s = await setup({}, folder);
    cleanup.push(s.dir, folder);
    // The first call creates the folder and tells where to write.
    await expect(call(s.tools, "run_scratch", { path: "t.py" })).rejects.toThrow(/does not exist/);
    const dir = join(folder, ".xrpcode", "tmp");
    expect(readFileSync(join(dir, ".gitignore"), "utf8")).toBe("*\n");
    writeFileSync(join(dir, "t.py"), "print('hi')");
    for (const path of ["t.py", ".xrpcode/tmp/t.py", join(dir, "t.py")]) {
      const r = (await call(s.tools, "run_scratch", { path })) as { finished: boolean; output: string; error: string | null };
      expect(r).toEqual({ finished: true, output: "hi\r\n", error: null });
    }
    expect(s.uploads).toEqual([]);
    expect(s.fake.files.size).toBe(0);
    expect(s.fake.resetBotCount).toBe(3); // the motors are reset after every run
  });

  it("run_scratch refuses files outside the folder, large files and a busy robot (#186)", async () => {
    const folder = mkdtempSync(join(tmpdir(), "scratch-"));
    const s = await setup({}, folder);
    cleanup.push(s.dir, folder);
    writeFileSync(join(folder, "main.py"), "print(1)");
    await expect(call(s.tools, "run_scratch", { path: "../../main.py" })).rejects.toThrow(/only runs files in/);
    writeFileSync(join(folder, ".xrpcode", "tmp", "big.py"), "#".repeat(64 * 1024 + 1));
    await expect(call(s.tools, "run_scratch", { path: "big.py" })).rejects.toThrow(/larger than 64 KB/);
    expect(s.fake.commands).toEqual([]);
    s.fake.setProgram("/loop.py", FakeRobot.programLoop({ intervalMs: 10 }));
    await call(s.tools, "run_program", { path: "/loop.py", wait_s: 1 });
    await expect(call(s.tools, "run_scratch", { path: "big.py" })).rejects.toThrow(/stop_program/);
    await call(s.tools, "stop_program");
  });

  it("a chat works with its own robot only (#183)", async () => {
    const s = await setup();
    cleanup.push(s.dir);
    const own = await s.store.create(ID, "codex");
    const other = await s.store.create("00000000000fffff", "codex");
    const status = (chatId: string, args = {}) => s.tools.find("robot_status")!.handler(args, { chatId });
    expect(await status(own.id, { robot: "alice" })).toMatchObject({ summary: { id: ID } });
    expect(await status(other.id)).toMatchObject({ summary: null }); // its own robot, not the connected one
    await expect(status(other.id, { robot: "alice" })).rejects.toThrow(/This chat is about/);
  });

  it("a robot tool waits for a dropped robot, then says it is disconnected (#183)", async () => {
    const s = await setup();
    cleanup.push(s.dir);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      s.manager.session = () => null as never;
      const failed = expect(call(s.tools, "list_robot_files", { robot: ID })).rejects.toThrow("The robot is disconnected; ask the student to reconnect it.");
      await vi.advanceTimersByTimeAsync(11_000);
      await failed;
      const waiting = call(s.tools, "stop_program", { robot: ID });
      await vi.advanceTimersByTimeAsync(3000);
      const stop = vi.fn(async () => undefined);
      s.manager.session = () => ({ stop }) as never;
      await vi.advanceTimersByTimeAsync(300);
      expect(await waiting).toEqual({ stopped: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it("exec_python over 4 KB is a ToolError", async () => {
    const s = await setup();
    cleanup.push(s.dir);
    await expect(call(s.tools, "exec_python", { code: "x".repeat(5000) })).rejects.toBeInstanceOf(ToolError);
  });

  it("robot_wiring reads twin.json once and caches it", async () => {
    const s = await setup({ "/lib/xrpcode/twin.json": JSON.stringify({ motors: { left: 1 } }) });
    cleanup.push(s.dir);
    expect(await call(s.tools, "robot_wiring")).toEqual({ motors: { left: 1 } });
    const before = s.fake.commands.length;
    expect(await call(s.tools, "robot_wiring")).toEqual({ motors: { left: 1 } });
    expect(s.fake.commands.length).toBe(before);
  });

  it("has no write_robot_file tool", async () => {
    const s = await setup();
    cleanup.push(s.dir);
    expect(s.tools.find("write_robot_file")).toBeUndefined();
    expect(s.tools.TOOLS.map((t) => t.name)).toContain("run_program");
  });
});

describe("page tools and commit_and_push (#189, #191)", () => {
  /** An open page that answers every request with `reply(action, args)`. */
  function openPage(t: Awaited<ReturnType<typeof setup>>, reply: (action: string, args: any) => unknown) {
    const requests: { action: string; args: any }[] = [];
    let onMessage: (d: string) => void = () => undefined;
    t.pages.attach(ID, {
      send: (text) => {
        const { id, action, args } = JSON.parse(text);
        requests.push({ action, args });
        queueMicrotask(() => onMessage(JSON.stringify({ type: "reply", id, result: reply(action, args) })));
      },
      on: (event: string, cb: any) => event === "message" && (onMessage = cb),
    });
    return requests;
  }

  it("commits and pushes the sync directory", async () => {
    const t = await setup();
    git.gitCommitPush.mockClear();
    expect(await call(t.tools, "commit_and_push", { message: " Add line follower " })).toEqual({ pushed: true, git: { isRepo: true } });
    expect(git.gitCommitPush).toHaveBeenCalledWith("/tmp/ws", "/tmp/ws/robot", "Add line follower");
  });

  it("asks the page for a missing GitHub sign-in", async () => {
    const t = await setup();
    git.gitCommitPush.mockRejectedValueOnce(new HttpError(412, "git_auth", "sign in"));
    await expect(call(t.tools, "commit_and_push", { message: "x" })).rejects.toThrow(/Code page/);
    const requests = openPage(t, () => null);
    git.gitCommitPush.mockRejectedValueOnce(new HttpError(412, "git_auth", "sign in"));
    await expect(call(t.tools, "commit_and_push", { message: "x" })).rejects.toThrow(/page now asks/);
    expect(requests).toEqual([{ action: "git_setup", args: { setup: "git_auth", message: "x" } }]);
  });

  it("reads, opens and pictures the page", async () => {
    const t = await setup();
    await expect(call(t.tools, "current_page")).rejects.toThrow(/not open/);
    const requests = openPage(t, (action) => (action === "screenshot" ? { data: "AAAA", mimeType: "image/png" } : { subpage: "code" }));
    expect(await call(t.tools, "current_page")).toEqual({ subpage: "code" });
    expect(await call(t.tools, "open_page", { subpage: "code", file: "/start.py" })).toEqual({ opened: "code" });
    await expect(call(t.tools, "open_page", { subpage: "control", file: "/start.py" })).rejects.toThrow(/only works/);
    const shot = await call(t.tools, "page_screenshot", { target: "twin" });
    expect(shot).toBeInstanceOf(ImageResult);
    expect(requests.map((r) => r.action)).toEqual(["current_page", "open_page", "screenshot"]);
  });

  it("connects, disconnects and switches transports (#190)", async () => {
    const t = await setup();
    const state = { robot: "alice-a1b2c", transport: "usb", state: "connected", running: false };
    expect(await call(t.tools, "connect", { transport: "wifi" })).toEqual(state);
    expect(t.manager.connect).toHaveBeenCalledWith(ID, { transport: "wifi" });
    expect(await call(t.tools, "switch_transport", { transport: "auto" })).toEqual(state);
    expect(t.manager.switch).toHaveBeenCalledWith(ID, null);
    await call(t.tools, "disconnect");
    expect(t.manager.disconnect).toHaveBeenCalledWith(ID);
  });

  it("sets up Wi-Fi through the page, never over Wi-Fi, and hides the password (#190)", async () => {
    const t = await setup();
    const asked = vi.spyOn(t.approvals, "checkExternal");
    const requests = openPage(t, () => ({ ip: "10.0.0.5" }));
    const result = await call(t.tools, "configure_wifi", { ssid: "Lab", password: "s3cret-pw" });
    expect(result).toMatchObject({ ip: "10.0.0.5", restarted: true });
    expect(requests).toEqual([{ action: "configure_wifi", args: { ssid: "Lab", password: "s3cret-pw" } }]);
    expect(JSON.stringify(asked.mock.calls)).not.toContain("s3cret-pw");
    t.summary.connection!.transport = "wifi";
    await expect(call(t.tools, "configure_wifi", { ssid: "Lab" })).rejects.toThrow(/USB or Bluetooth/);
  });

  it("asks only when robot_settings renames (#190)", async () => {
    const t = await setup();
    const asked = vi.spyOn(t.approvals, "checkExternal");
    openPage(t, () => ({ name: "bob" }));
    await call(t.tools, "robot_settings");
    expect(asked).not.toHaveBeenCalled();
    await expect(call(t.tools, "robot_settings", { name: "Not Valid!" })).rejects.toThrow(/lowercase/);
    await call(t.tools, "robot_settings", { name: "bob" });
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it("updates the twin on the robot, the wiring cache and the open page (#188)", async () => {
    const old = { version: 1, notes: {}, motors: [], chassis: "standard", model: null, updated: 9_000_000_000 };
    const t = await setup({ "/lib/xrpcode/twin.json": JSON.stringify(old) });
    const requests = openPage(t, () => true);
    const changes = { motors: [{ type: "n20", port: "motor_3", label: "Lift" }], notes: [{ connector: "motor_3", text: "Lifts the arm" }] };
    await call(t.tools, "twin_update", { changes });
    const saved = JSON.parse(new TextDecoder().decode(await t.session.readFile("/lib/xrpcode/twin.json")));
    expect(saved).toMatchObject({ updated: 9_000_000_001, motors: [{ id: "m1", port: "motor_3" }], notes: { motor_3: { text: "Lifts the arm" } } });
    expect(await call(t.tools, "robot_wiring")).toEqual(saved);
    expect(requests.map((r) => r.action)).toEqual(["twin_reload"]);

    await expect(call(t.tools, "twin_update", { changes: { remove_motors: ["m7"] } })).rejects.toThrow(/no motor "m7"/);
    expect(JSON.parse(new TextDecoder().decode(await t.session.readFile("/lib/xrpcode/twin.json")))).toEqual(saved);
  });
});
