// WorkspaceManager: folder naming, rename handling, initial pull.
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { WorkspaceManager } from "../../../app/src/workspace/manager";
import { FakeConnections, makeRobot, tempDir } from "./_helpers";

const ID = "bd545c596a4d500a";
const robot = (name: string) => ({ id: ID, name, shortId: "d500a" });

describe("WorkspaceManager", () => {
  it("names the folder after the slug and finds it again after a rename", async () => {
    const root = await tempDir();
    const conns = new FakeConnections();
    conns.robots = [robot("alpha")];
    const mgr = new WorkspaceManager(conns, root);
    const first = await mgr.workspace(ID);
    expect(await mgr.path(ID)).toBe(join(root, "alpha-d500a"));
    expect(await mgr.workspace(ID)).toBe(first);
    await first.write("keep.py", new TextEncoder().encode("1"));

    conns.robots = [robot("beta")];
    const again = await mgr.workspace(ID);
    expect(again.root).toBe(join(root, "beta-d500a"));
    expect(await readdir(root)).toEqual(["beta-d500a"]);
    expect(await readFile(join(again.root, "keep.py"), "utf8")).toBe("1");

    // A fresh manager (app restart) finds the same folder by robotId.
    const mgr2 = new WorkspaceManager(conns, root);
    expect((await mgr2.workspace(ID)).root).toBe(again.root);
    mgr.close();
    mgr2.close();
  });

  it("unknown robot -> 404 unknown_robot", async () => {
    const mgr = new WorkspaceManager(new FakeConnections(), await tempDir());
    await expect(mgr.workspace("nope")).rejects.toMatchObject({ status: 404, code: "unknown_robot" });
  });

  it("the first connect creates the folder and pulls; a later app run does not", async () => {
    const root = await tempDir();
    const conns = new FakeConnections();
    conns.robots = [robot("alpha")];
    const { session } = await makeRobot({ "/main.py": "print(1)" });
    const mgr = new WorkspaceManager(conns, root);
    conns.connect(ID, session);
    await mgr.idle();
    expect(await readFile(join(root, "alpha-d500a", "main.py"), "utf8")).toBe("print(1)");

    // Local deletion + "app restart": the existing folder is not pulled again.
    await (await mgr.workspace(ID)).remove("main.py");
    const mgr2 = new WorkspaceManager(conns, root);
    conns.connect(ID, session);
    await mgr2.idle();
    await expect(readFile(join(root, "alpha-d500a", "main.py"))).rejects.toThrow();
    mgr.close();
    mgr2.close();
  });
});
