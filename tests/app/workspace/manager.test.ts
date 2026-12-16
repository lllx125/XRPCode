// WorkspaceManager: default folders, links to other folders (#31), initial pull.
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { WorkspaceManager } from "../../../app/src/workspace/manager";
import { FakeConnections, makeRobot, tempDir } from "./_helpers";

const ID = "bd545c596a4d500a";
const ID2 = "aaaaaaaaaaaaaaaa";
const robot = (name: string) => ({ id: ID, name, shortId: "d500a" });

async function setup() {
  const root = await tempDir();
  const data = await tempDir();
  const conns = new FakeConnections();
  conns.robots = [robot("alpha")];
  return { root, data, conns, mgr: new WorkspaceManager(conns, root, data) };
}

describe("WorkspaceManager", () => {
  it("gives an unlinked robot the default folder and keeps it after a rename", async () => {
    const { root, data, conns, mgr } = await setup();
    const first = await mgr.workspace(ID);
    expect(await mgr.path(ID)).toBe(join(root, "alpha-d500a"));
    expect(await mgr.workspace(ID)).toBe(first);
    expect((await mgr.info(ID)).isDefault).toBe(true);

    conns.robots = [robot("beta")];
    // A fresh manager (app restart) finds the same folder through workspaces.json.
    const mgr2 = new WorkspaceManager(conns, root, data);
    expect(await mgr2.path(ID)).toBe(join(root, "alpha-d500a"));
    mgr.close();
    mgr2.close();
  });

  it("a default name used by another robot gets -2", async () => {
    const { root, conns, mgr } = await setup();
    conns.robots = [robot("alpha"), { id: ID2, name: "alpha", shortId: "d500a" }];
    await mgr.workspace(ID);
    expect(await mgr.path(ID2)).toBe(join(root, "alpha-d500a-2"));
    mgr.close();
  });

  it("unknown robot -> 404 unknown_robot", async () => {
    const { mgr } = await setup();
    await expect(mgr.workspace("nope")).rejects.toMatchObject({ status: 404, code: "unknown_robot" });
  });

  it("the first connect creates the default folder and pulls; a later app run does not", async () => {
    const { root, data, conns, mgr } = await setup();
    const { session } = await makeRobot({ "/start.py": "print(1)" });
    conns.connect(ID, session);
    await mgr.idle();
    expect(await readFile(join(root, "alpha-d500a", "start.py"), "utf8")).toBe("print(1)");

    await (await mgr.workspace(ID)).remove("start.py");
    const mgr2 = new WorkspaceManager(conns, root, data);
    conns.connect(ID, session);
    await mgr2.idle();
    await expect(readFile(join(root, "alpha-d500a", "start.py"))).rejects.toThrow();
    mgr.close();
    mgr2.close();
  });

  it("link() switches folders without syncing and broadcasts linked", async () => {
    const { data, conns, mgr } = await setup();
    const { session, fake } = await makeRobot({ "/start.py": "robot" });
    conns.sessions.set(ID, session);
    await mgr.workspace(ID);
    const repo = await tempDir();
    await mkdir(join(repo, "robot"));
    await writeFile(join(repo, "robot", "start.py"), "repo");
    const events: unknown[] = [];
    mgr.onLinked(ID, (info) => events.push(info));
    const commands = fake.commands.length;

    const info = await mgr.link(ID, { folder: repo, syncRoot: "./robot/" });
    expect(info).toMatchObject({ path: repo, syncRoot: "robot", isDefault: false, sharedWith: [] });
    expect(fake.commands.length).toBe(commands); // nothing read from or written to the robot
    expect(await readFile(join(repo, "robot", "start.py"), "utf8")).toBe("repo");
    expect(await mgr.syncDir(ID)).toBe(join(repo, "robot"));
    expect(events).toHaveLength(1);
    await expect(stat(join(data, "sync", `${ID}.json`))).rejects.toThrow(); // old state deleted
    expect(await readdir(repo)).toEqual(["robot"]); // nothing written into the repo
    mgr.close();
  });

  it("link() validates the folder", async () => {
    const { mgr } = await setup();
    const base = await tempDir();
    await expect(mgr.link(ID, { folder: "relative/x" })).rejects.toMatchObject({ code: "invalid_path" });
    await expect(mgr.link(ID, { folder: join(base, "missing") })).rejects.toMatchObject({ status: 404, code: "not_found" });
    await writeFile(join(base, "file"), "x");
    await expect(mgr.link(ID, { folder: join(base, "file") })).rejects.toMatchObject({ code: "not_a_directory" });
    await expect(mgr.link(ID, { folder: base, syncRoot: "../x" })).rejects.toMatchObject({ code: "invalid_sync_root" });
    const info = await mgr.link(ID, { folder: join(base, "new"), create: true });
    expect((await stat(info.path)).isDirectory()).toBe(true);
    mgr.close();
  });

  it("two robots can share a folder with separate sync states", async () => {
    const { conns, mgr } = await setup();
    conns.robots = [robot("alpha"), { id: ID2, name: "beta", shortId: "aaaaa" }];
    const a = await makeRobot({});
    const b = await makeRobot({});
    conns.sessions.set(ID, a.session);
    conns.sessions.set(ID2, b.session);
    const repo = await tempDir();
    await writeFile(join(repo, "start.py"), "shared");
    await mgr.link(ID, { folder: repo });
    expect((await mgr.link(ID2, { folder: repo })).sharedWith).toEqual([ID]);
    expect((await mgr.info(ID)).sharedWith).toEqual([ID2]);

    await (await mgr.workspace(ID)).upload(["start.py"]);
    expect(a.fake.files.has("/start.py")).toBe(true);
    expect(b.fake.files.has("/start.py")).toBe(false);
    expect((await (await mgr.workspace(ID2)).status()).map((f) => f.state)).toEqual(["unknown"]);
    mgr.close();
  });
});
