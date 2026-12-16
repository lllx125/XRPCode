// Workspace: sync states, upload/pull, path validation, snippets, watching.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { RobotBusyError, parseSnippetCall } from "@xrpcode/core";
import { FakeRobot } from "../../core/connection/fake-robot";
import { snippetHash, snippetWalk } from "../../../app/src/workspace/snippets";
import { Workspace } from "../../../app/src/workspace/workspace";
import { makeRobot, sleep, tempDir } from "./_helpers";

const FILES = {
  "/start.py": "print('hi')\n",
  "/lib/util.py": "x = 1\n",
  "/lib/XRPLib/motor.py": "system",
  "/lib/xrpcode/VERSION": "1",
  "/boot.py": "boot",
};

/** A workspace on a fresh folder; `syncRoot` other than "." makes `root` a subfolder of `folder`. */
async function setup(files: Record<string, string> = FILES, syncRoot = ".") {
  const robot = await makeRobot(files);
  const folder = await tempDir();
  const data = await tempDir();
  const dbPath = join(data, "sync", "bd545c596a4d500a.json");
  const ws = new Workspace(folder, syncRoot, "bd545c596a4d500a", () => robot.session, dbPath);
  await ws.init();
  return { ...robot, ws, root: ws.root, folder, data, dbPath };
}

const states = async (ws: Workspace) => Object.fromEntries((await ws.status()).map((f) => [f.path, f.state]));
const text = async (p: string) => readFile(p, "utf8");

describe("initial pull", () => {
  it("copies non-system robot files and no system path", async () => {
    const { ws, root } = await setup();
    const r = await ws.pull();
    expect(r.done.sort()).toEqual(["lib/util.py", "start.py"]);
    expect(await text(join(root, "start.py"))).toBe("print('hi')\n");
    await expect(readFile(join(root, "boot.py"))).rejects.toThrow();
    await expect(readFile(join(root, "lib/XRPLib/motor.py"))).rejects.toThrow();
    expect(await states(ws)).toEqual({ "start.py": "synced", "lib/util.py": "synced" });
  });
});

describe("scanRobot", () => {
  it("hashes only files whose size equals the base size", async () => {
    const { ws, fake, hashed, root } = await setup();
    await ws.pull();
    // Robot edit with a different size, and an untouched file.
    fake.writeFile("/start.py", "print('hello there')\n");
    hashed.length = 0;
    await ws.scanRobot();
    expect(hashed).toEqual(["/lib/util.py"]);
    expect((await states(ws))["start.py"]).toBe("robot_changed");
    // The walk snippet carried the system paths to skip, the hash snippet only paths.
    expect(fake.commands.some((c) => c === snippetWalk())).toBe(true);
    expect(root).toBeTruthy();
  });

  it("throws RobotBusyError while a program runs", async () => {
    const { ws, fake, session } = await setup();
    fake.setProgram("/loop.py", FakeRobot.programLoop({ intervalMs: 10 }));
    const run = session.run("/loop.py", () => undefined);
    await sleep(100);
    await expect(ws.scanRobot()).rejects.toBeInstanceOf(RobotBusyError);
    await session.stop();
    await run;
  });

  it("without a session fails with 409 robot_not_connected", async () => {
    const root = await tempDir();
    const ws = new Workspace(root, ".", "id", () => null, join(root, "..", "db-" + Date.now() + ".json"));
    await ws.init();
    await expect(ws.scanRobot()).rejects.toMatchObject({ status: 409, code: "robot_not_connected" });
  });
});

describe("sync states", () => {
  it("local edit -> upload -> synced; robot edit -> pull", async () => {
    const { ws, root, fake } = await setup();
    await ws.pull();
    await writeFile(join(root, "start.py"), "print('local')\n");
    expect((await ws.status(true)).find((f) => f.path === "start.py")?.state).toBe("local_changed");
    const up = await ws.upload();
    expect(up.done).toEqual(["start.py"]);
    expect(Buffer.from(fake.files.get("/start.py")!).toString()).toBe("print('local')\n");
    expect((await states(ws))["start.py"]).toBe("synced");

    fake.writeFile("/lib/util.py", "x = 2222\n");
    expect((await ws.status(true)).find((f) => f.path === "lib/util.py")?.state).toBe("robot_changed");
    expect((await ws.pull()).done).toEqual(["lib/util.py"]);
    expect(await text(join(root, "lib/util.py"))).toBe("x = 2222\n");
  });

  it("both edited -> conflict; upload refuses, force overwrites; pull(paths) takes the robot copy", async () => {
    const { ws, root, fake } = await setup();
    await ws.pull();
    await writeFile(join(root, "start.py"), "local edit!\n");
    fake.writeFile("/start.py", "robot edit!!\n");
    expect((await ws.status(true)).find((f) => f.path === "start.py")?.state).toBe("conflict");
    const refused = await ws.upload();
    expect(refused).toMatchObject({ done: [], conflicts: ["start.py"] });
    expect(Buffer.from(fake.files.get("/start.py")!).toString()).toBe("robot edit!!\n");
    // A plain pull leaves the conflicting file alone.
    expect((await ws.pull()).conflicts).toEqual(["start.py"]);
    expect(await text(join(root, "start.py"))).toBe("local edit!\n");
    // Explicit pull of that path = "use robot version".
    expect((await ws.pull(["start.py"])).done).toEqual(["start.py"]);
    expect(await text(join(root, "start.py"))).toBe("robot edit!!\n");

    await writeFile(join(root, "start.py"), "mine again\n");
    fake.writeFile("/start.py", "theirs again\n");
    await ws.status(true);
    const forced = await ws.upload(undefined, true);
    expect(forced.done).toEqual(["start.py"]);
    expect(Buffer.from(fake.files.get("/start.py")!).toString()).toBe("mine again\n");
  });

  it("new local files are local_only and upload creates parent folders", async () => {
    const { ws, root, fake } = await setup();
    await ws.pull();
    await mkdir(join(root, "new/deep"), { recursive: true });
    await writeFile(join(root, "new/deep/a.py"), "a");
    expect((await ws.status(true)).find((f) => f.path === "new/deep/a.py")?.state).toBe("local_only");
    expect((await ws.upload()).done).toEqual(["new/deep/a.py"]);
    expect(fake.files.has("/new/deep/a.py")).toBe(true);
    expect(fake.dirs.has("/new/deep")).toBe(true);
  });

  it("re-hashes one file on upload when the scan is old", async () => {
    const { ws, root, fake, hashed } = await setup();
    await ws.pull();
    await writeFile(join(root, "start.py"), "edited locally\n");
    await ws.status(true);
    // Make the scan look stale: a robot edit after it must be noticed.
    (ws as unknown as { db: { robotScannedAt: number } }).db.robotScannedAt = Date.now() - 60_000;
    fake.writeFile("/start.py", "robot got there first\n");
    hashed.length = 0;
    const r = await ws.upload(["start.py"]);
    expect(r.conflicts).toEqual(["start.py"]);
    expect(hashed).toEqual(["/start.py"]);
  });

  it("deletions are not propagated", async () => {
    const { ws, root } = await setup();
    await ws.pull();
    await ws.remove("start.py");
    expect((await states(ws))["start.py"]).toBe("robot_only");
    expect(await ws.pull()).toMatchObject({ done: ["start.py"] });
    expect(await text(join(root, "start.py"))).toBe("print('hi')\n");
  });
});

describe("path validation", () => {
  it.each(["../x", "a/../../x", "/etc/passwd", "C:\\x", "x\0y"])("rejects %j", async (p) => {
    const { ws } = await setup();
    await expect(ws.read(p)).rejects.toMatchObject({ status: 400, code: "invalid_path" });
    await expect(ws.write(p, new Uint8Array())).rejects.toMatchObject({ status: 400 });
  });

  it("local operations work", async () => {
    const { ws } = await setup();
    await ws.mkdir("d/e");
    await ws.write("d/e/f.py", new TextEncoder().encode("hi"));
    expect(await ws.list("d/e")).toEqual([{ name: "f.py", type: "file", size: 2 }]);
    await ws.rename("d/e/f.py", "g/h.py");
    expect(Buffer.from(await ws.read("g/h.py")).toString()).toBe("hi");
    await ws.remove("g");
    await expect(ws.read("g/h.py")).rejects.toMatchObject({ status: 404 });
    expect((await ws.list("")).map((e) => e.name)).not.toContain(".xrpcode");
  });
});

describe("linked folders (#31)", () => {
  it("with syncRoot 'robot' only that subfolder is the robot's /", async () => {
    const { ws, folder, fake } = await setup({}, "robot");
    await mkdir(join(folder, "tests"), { recursive: true });
    await writeFile(join(folder, "tests", "t.py"), "test");
    await writeFile(join(folder, "robot", "start.py"), "print(1)");
    await ws.scanRobot();
    expect(await states(ws)).toEqual({ "start.py": "local_only" });
    expect(await ws.upload()).toMatchObject({ done: ["start.py"] });
    expect(Buffer.from(fake.files.get("/start.py")!).toString()).toBe("print(1)");
    expect(fake.files.has("/tests/t.py")).toBe(false);
  });

  it("ignores built-in names and .xrpignore patterns on both sides", async () => {
    const { ws, root, fake } = await setup({ "/notes.log": "log", "/start.py": "m" });
    const put = async (p: string, t = "x") => {
      await mkdir(join(root, p, ".."), { recursive: true });
      await writeFile(join(root, p), t);
    };
    for (const p of ["README.md", "AGENTS.md", ".git/config", "node_modules/x.js", "src/__pycache__/a.pyc", "tests/t.py", "a.log", "keep.py"]) await put(p);
    await put(".xrpignore", "# comment\ntests/\n*.log\n");
    await ws.init(); // reload the rules
    await ws.scanRobot();
    expect(await states(ws)).toEqual({ "keep.py": "local_only", "start.py": "robot_only" });
    expect((await ws.list("")).map((e) => e.name).sort()).toEqual(["keep.py", "src"]);
    const up = await ws.upload();
    expect(up.done).toEqual(["keep.py"]);
    expect((await ws.pull()).done).toEqual(["start.py"]);
    await expect(readFile(join(root, "notes.log"))).rejects.toThrow();
    expect(fake.files.has("/README.md")).toBe(false);
  });

  it("deleteOnRobot removes only robot_only files", async () => {
    const { ws, root, fake } = await setup({ "/old.py": "o", "/start.py": "m" });
    await ws.pull();
    await writeFile(join(root, "start.py"), "changed locally");
    await ws.remove("old.py");
    const r = await ws.deleteOnRobot(["old.py", "start.py"]);
    expect(r.done).toEqual(["old.py"]);
    expect(Object.keys(r.errors)).toEqual(["start.py"]);
    expect(fake.files.has("/old.py")).toBe(false);
    expect(fake.files.has("/start.py")).toBe(true);
  });

  it("forced upload / pull overwrite conflicts", async () => {
    const { ws, root, fake } = await setup({ "/start.py": "base" });
    await ws.pull();
    await writeFile(join(root, "start.py"), "local edit");
    fake.writeFile("/start.py", "robot edit!");
    await ws.scanRobot();
    expect((await states(ws))["start.py"]).toBe("conflict");
    expect((await ws.pull(undefined, false)).conflicts).toEqual(["start.py"]);
    expect((await ws.pull(undefined, true)).done).toEqual(["start.py"]);
    expect(await text(join(root, "start.py"))).toBe("robot edit!");
    await writeFile(join(root, "start.py"), "mine");
    fake.writeFile("/start.py", "theirs!");
    await ws.scanRobot();
    expect((await ws.upload(["start.py"], true)).done).toEqual(["start.py"]);
    expect(Buffer.from(fake.files.get("/start.py")!).toString()).toBe("mine");
  });

  it("writes nothing inside the folder; the state lives at dbPath", async () => {
    const { ws, folder, dbPath } = await setup();
    await ws.pull();
    const { readdir } = await import("node:fs/promises");
    expect((await readdir(folder)).sort()).toEqual(["lib", "start.py"]);
    expect(JSON.parse(await text(dbPath)).folder).toBe(folder);
  });
});

describe("snippets", () => {
  it("output lines stay under 160 characters for 90-character paths", async () => {
    const long = "/" + "d".repeat(40) + "/" + "f".repeat(45) + ".py"; // 90 characters
    expect(long.length).toBe(90);
    const { fake, session } = await makeRobot({ [long]: "x" });
    const walk = await session.exec(snippetWalk());
    const hash = await session.exec(snippetHash([long]));
    for (const line of (walk.stdout + hash.stdout).split(/\r?\n/)) expect(line.length).toBeLessThan(160);
    expect(walk.stdout).toContain(long);
    expect(parseSnippetCall(snippetHash([long]))).not.toBeNull();
    expect(fake.commands.length).toBe(2);
  });
});

describe("watch", () => {
  it("reports a file written to disk once, and ignores .git and tmp files", async () => {
    const { ws, root } = await setup();
    const events: unknown[] = [];
    const off = ws.watch((e) => events.push(e));
    await sleep(100);
    await mkdir(join(root, ".git"), { recursive: true });
    await writeFile(join(root, ".git", "x.json"), "{}");
    await writeFile(join(root, "scratch.tmp"), "t");
    await sleep(500);
    expect(events).toEqual([]);
    await writeFile(join(root, "agent.py"), "1");
    await writeFile(join(root, "agent2.py"), "2");
    await sleep(600);
    expect(events).toHaveLength(1);
    expect((events[0] as { paths: string[] }).paths).toEqual(["agent.py", "agent2.py"]);
    off();
  });

  it("still reports a real child file whose name matches basename(root)", async () => {
    const { ws, root } = await setup();
    const events: { type: string; paths: string[] }[] = [];
    const off = ws.watch((e) => events.push(e as { type: string; paths: string[] }));
    await sleep(100);
    const sameName = basename(root);
    await writeFile(join(root, sameName), "ok");
    await sleep(500);
    expect(events).toEqual([{ type: "changed", paths: [sameName] }]);
    off();
  });
});
