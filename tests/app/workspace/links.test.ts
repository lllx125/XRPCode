// LinkStore and normalizeSyncRoot.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LinkStore, normalizeSyncRoot } from "../../../app/src/workspace/links";
import { tempDir } from "./_helpers";

describe("normalizeSyncRoot", () => {
  it.each([["", "."], [".", "."], ["./", "."], ["robot/", "robot"], ["./robot", "robot"], ["robot\\sub", "robot/sub"]])("%j -> %j", (a, b) => {
    expect(normalizeSyncRoot(a)).toBe(b);
  });
  it.each(["/abs", "../x", "a/../b", "C:\\x"])("rejects %j", (a) => {
    expect(() => normalizeSyncRoot(a)).toThrow(expect.objectContaining({ code: "invalid_sync_root" }));
  });
});

describe("LinkStore", () => {
  it("round-trips through the file and finds robots sharing a folder", async () => {
    const path = join(await tempDir(), "workspaces.json");
    const a = new LinkStore(path);
    await a.load();
    await a.set("r1", { folder: "/repo", syncRoot: ".", isDefault: false });
    await a.set("r2", { folder: "/repo/", syncRoot: "robot", isDefault: false });
    const b = new LinkStore(path);
    await b.load();
    expect(b.get("r2")).toEqual({ folder: "/repo/", syncRoot: "robot", isDefault: false });
    expect(b.robotsFor("/repo").sort()).toEqual(["r1", "r2"]);
    expect(b.get("none")).toBeNull();
  });
});
