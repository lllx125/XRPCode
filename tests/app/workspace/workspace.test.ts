// Workspace: sync states, upload/pull, path validation, snippets, watching.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RobotBusyError, parseSnippetCall } from "@xrpcode/core";
import { FakeRobot } from "../../core/connection/fake-robot";
import { snippetHash, snippetWalk } from "../../../app/src/workspace/snippets";
import { Workspace } from "../../../app/src/workspace/workspace";
import { makeRobot, sleep, tempDir } from "./_helpers";

const FILES = {
  "/main.py": "print('hi')\n",
  "/lib/util.py": "x = 1\n",
  "/lib/XRPLib/motor.py": "system",
  "/lib/xrpcode/VERSION": "1",
  "/boot.py": "boot",
};

async function setup(files: Record<string, string> = FILES) {
  const robot = await makeRobot(files);
  const root = await tempDir();
  const ws = new Workspace(root, "bd545c596a4d500a", () => robot.session);
  await ws.init();
  return { ...robot, ws, root };
}

const states = async (ws: Workspace) => Object.fromEntries((await ws.status()).map((f) => [f.path, f.state]));
const text = async (p: string) => readFile(p, "utf8");

describe("initial pull", () => {
  it("copies non-system robot files and no system path", async () => {
    const { ws, root } = await setup();
    const r = await ws.pull();
    expect(r.done.sort()).toEqual(["lib/util.py", "main.py"]);
    expect(await text(join(root, "main.py"))).toBe("print('hi')\n");
    await expect(readFile(join(root, "boot.py"))).rejects.toThrow();
    await expect(readFile(join(root, "lib/XRPLib/motor.py"))).rejects.toThrow();
    expect(await states(ws)).toEqual({ "main.py": "synced", "lib/util.py": "synced" });
  });
});

describe("scanRobot", () => {
  it("hashes only files whose size equals the base size", async () => {
    const { ws, fake, hashed, root } = await setup();
    await ws.pull();
    // Robot edit with a different size, and an untouched file.
    fake.writeFile("/main.py", "print('hello there')\n");
    hashed.length = 0;
    await ws.scanRobot();
    expect(hashed).toEqual(["/lib/util.py"]);
    expect((await states(ws))["main.py"]).toBe("robot_changed");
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
    const ws = new Workspace(root, "id", () => null);
    await ws.init();
    await expect(ws.scanRobot()).rejects.toMatchObject({ status: 409, code: "robot_not_connected" });
  });
});

describe("sync states", () => {
  it("local edit -> upload -> synced; robot edit -> pull", async () => {
    const { ws, root, fake } = await setup();
    await ws.pull();
    await writeFile(join(root, "main.py"), "print('local')\n");
    expect((await ws.status(true)).find((f) => f.path === "main.py")?.state).toBe("local_changed");
    const up = await ws.upload();
    expect(up.done).toEqual(["main.py"]);
    expect(Buffer.from(fake.files.get("/main.py")!).toString()).toBe("print('local')\n");
    expect((await states(ws))["main.py"]).toBe("synced");

    fake.writeFile("/lib/util.py", "x = 2222\n");
    expect((await ws.status(true)).find((f) => f.path === "lib/util.py")?.state).toBe("robot_changed");
    expect((await ws.pull()).done).toEqual(["lib/util.py"]);
    expect(await text(join(root, "lib/util.py"))).toBe("x = 2222\n");
  });

  it("both edited -> conflict; upload refuses, force overwrites; pull(paths) takes the robot copy", async () => {
    const { ws, root, fake } = await setup();
    await ws.pull();
    await writeFile(join(root, "main.py"), "local edit!\n");
    fake.writeFile("/main.py", "robot edit!!\n");
    expect((await ws.status(true)).find((f) => f.path === "main.py")?.state).toBe("conflict");
    const refused = await ws.upload();
    expect(refused).toMatchObject({ done: [], conflicts: ["main.py"] });
    expect(Buffer.from(fake.files.get("/main.py")!).toString()).toBe("robot edit!!\n");
    // A plain pull leaves the conflicting file alone.
    expect((await ws.pull()).conflicts).toEqual(["main.py"]);
    expect(await text(join(root, "main.py"))).toBe("local edit!\n");
    // Explicit pull of that path = "use robot version".
    expect((await ws.pull(["main.py"])).done).toEqual(["main.py"]);
    expect(await text(join(root, "main.py"))).toBe("robot edit!!\n");

    await writeFile(join(root, "main.py"), "mine again\n");
    fake.writeFile("/main.py", "theirs again\n");
    await ws.status(true);
    const forced = await ws.upload(undefined, true);
    expect(forced.done).toEqual(["main.py"]);
    expect(Buffer.from(fake.files.get("/main.py")!).toString()).toBe("mine again\n");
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
    await writeFile(join(root, "main.py"), "edited locally\n");
    await ws.status(true);
    // Make the scan look stale: a robot edit after it must be noticed.
    (ws as unknown as { db: { robotScannedAt: number } }).db.robotScannedAt = Date.now() - 60_000;
    fake.writeFile("/main.py", "robot got there first\n");
    hashed.length = 0;
    const r = await ws.upload(["main.py"]);
    expect(r.conflicts).toEqual(["main.py"]);
    expect(hashed).toEqual(["/main.py"]);
  });

  it("deletions are not propagated", async () => {
    const { ws, root } = await setup();
    await ws.pull();
    await ws.remove("main.py");
    expect((await states(ws))["main.py"]).toBe("robot_only");
    expect(await ws.pull()).toMatchObject({ done: ["main.py"] });
    expect(await text(join(root, "main.py"))).toBe("print('hi')\n");
  });
});

describe("path validation", () => {
  it.each(["../x", "a/../../x", "/etc/passwd", "C:\\x", ".xrpcode/sync.json", "x\0y"])("rejects %j", async (p) => {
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
  it("reports a file written to disk once, and ignores .xrpcode and tmp files", async () => {
    const { ws, root } = await setup();
    const events: unknown[] = [];
    const off = ws.watch((e) => events.push(e));
    await sleep(100);
    await writeFile(join(root, ".xrpcode", "x.json"), "{}");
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
});
