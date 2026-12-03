import { describe, expect, it, vi } from "vitest";
import { installedDrivers } from "@/coding/drivers";
import { rewritePluginSource } from "@/coding/blockly/plugins";
import { fileSourceFor, joinPath, parentOf, ancestorsOf } from "@/coding/file-source";
import { xrpwebAssetUrl } from "@/coding/xrpweb-url";

describe("plugin scripts", () => {
  it("rewrites the bare Blockly imports to window globals", () => {
    const out = rewritePluginSource(`import * as Blockly from 'blockly/core';\nimport { pythonGenerator } from "blockly/python";\nx();`);
    expect(out).toContain("const Blockly = window.Blockly;");
    expect(out).toContain("const pythonGenerator = window.BlocklyPython;");
    expect(out).not.toContain("import");
  });
});

describe("drivers", () => {
  it("lists installed names from /lib and tolerates a missing /lib", async () => {
    const ok = { listDir: vi.fn().mockResolvedValue([{ name: "a.py" }]) };
    expect([...(await installedDrivers(ok as never))]).toEqual(["a.py"]);
    const none = { listDir: vi.fn().mockRejectedValue(new Error("x")) };
    expect((await installedDrivers(none as never)).size).toBe(0);
  });
});

describe("file source helpers", () => {
  it("path helpers", () => {
    expect(joinPath("/", "a")).toBe("/a");
    expect(joinPath("/lib", "a")).toBe("/lib/a");
    expect(parentOf("/lib/a.py")).toBe("/lib");
    expect(parentOf("/a.py")).toBe("/");
    expect(ancestorsOf("/a/b/c.py")).toEqual(["/a", "/a/b"]);
  });
  it("picks the source by mode", () => {
    const session = {} as never;
    expect(fileSourceFor("app", { robotId: "r", session: null })?.kind).toBe("workspace");
    expect(fileSourceFor("browser", { robotId: null, session })?.kind).toBe("robot");
    expect(fileSourceFor("browser", { robotId: null, session: null })).toBeNull();
  });
  it("builds asset urls under the vendored base", () => {
    expect(xrpwebAssetUrl("drivers/drivers.json")).toContain("drivers/drivers.json");
  });
});
