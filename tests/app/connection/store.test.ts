// Tests of the known-robots file (specs/connection.md → "tests/app/connection/store.test.ts").
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { KnownRobotStore, type KnownRobot } from "../../../app/src/connection/store";

const robot: KnownRobot = {
  id: "bd545c596a4d500a",
  shortId: "d500a",
  name: "xrp-d500a",
  model: "SparkFun XRP Controller with RP2350",
  lastIp: "10.0.0.5",
  lastTransport: "usb",
  lastSeen: 1234,
  bleAddress: null,
};

const tempFile = async () => join(await mkdtemp(join(tmpdir(), "xrpcode-store-")), "robots.json");

describe("KnownRobotStore", () => {
  it("round-trips upsert → load in a new instance", async () => {
    const path = await tempFile();
    const a = new KnownRobotStore(path);
    await a.upsert(robot);
    await a.upsert({ ...robot, id: "0000000000012345", shortId: "12345", name: "other" });
    const b = new KnownRobotStore(path);
    const map = await b.load();
    expect(map.get(robot.id)).toEqual(robot);
    expect(b.byShortId("12345").map((r) => r.name)).toEqual(["other"]);
    expect(b.all()).toHaveLength(2);
    await b.remove(robot.id);
    expect(JSON.parse(await readFile(path, "utf8"))).toHaveLength(1);
  });

  it("missing file → empty map", async () => {
    expect((await new KnownRobotStore(await tempFile()).load()).size).toBe(0);
  });

  it("renames a corrupt file to .bad and loads an empty map", async () => {
    const path = await tempFile();
    await writeFile(path, "{not json");
    const map = await new KnownRobotStore(path).load();
    expect(map.size).toBe(0);
    expect(existsSync(path + ".bad")).toBe(true);
  });
});
