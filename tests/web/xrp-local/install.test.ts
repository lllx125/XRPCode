// Tests for web/src/xrp-local/install.ts (specs/xrp-local.md -> Tests -> install.test.ts).
import { describe, expect, it, vi } from "vitest";

// Installing ~25 KB through the fake REPL takes seconds.
vi.setConfig({ testTimeout: 60000 });
// @ts-expect-error plain .mjs helper without types
import { hashServiceFiles, listServiceFiles } from "../../../web/scripts/robot-files.mjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ReplRobotSession } from "@xrpcode/core";
import { SERVICE_FILES, SERVICE_VERSION, installServiceFiles, uninstallServiceFiles } from "../../../web/src/xrp-local/install";
import { FakeRobot } from "../../core/connection/fake-robot";

async function setup(files: Record<string, string> = {}) {
  const fake = new FakeRobot({ kind: "usb", files });
  await fake.transport.open();
  return { fake, session: new ReplRobotSession(fake.transport) };
}

const text = (fake: FakeRobot, path: string) => fake.readText(path);

describe("installServiceFiles", () => {
  it("writes every file, VERSION last, and reports byte progress", async () => {
    const { fake, session } = await setup();
    const progress: [number, number][] = [];
    await installServiceFiles(session, (d, t) => progress.push([d, t]));
    for (const f of SERVICE_FILES) expect(text(fake, f.path)).toBe(f.content);
    // VERSION is the last file written (its .tmp rename is the last rename).
    const renames = fake.commands.filter((c) => c.includes("os.rename") || c.includes("rename"));
    expect(renames[renames.length - 1]).toContain("/lib/xrpcode/VERSION");
    expect(renames[renames.length - 2]).toContain("/boot.py");
    const [done, total] = progress[progress.length - 1];
    expect(done).toBe(total);
    expect(total).toBeGreaterThan(0);
  });

  it("moves a foreign /boot.py to user_boot.py, but not our own on a second install", async () => {
    const { fake, session } = await setup({ "/boot.py": "print('mine')\n" });
    await installServiceFiles(session);
    expect(text(fake, "/lib/xrpcode/user_boot.py")).toBe("print('mine')\n");
    expect(text(fake, "/boot.py")).toContain("xrpcode-boot");
    await installServiceFiles(session);
    expect(text(fake, "/lib/xrpcode/user_boot.py")).toBe("print('mine')\n");
  });

  it("uninstall restores the user's boot.py and keeps config.json", async () => {
    const { fake, session } = await setup({ "/boot.py": "print('mine')\n", "/lib/xrpcode/config.json": "{}" });
    await installServiceFiles(session);
    await uninstallServiceFiles(session);
    expect(text(fake, "/boot.py")).toBe("print('mine')\n");
    expect(text(fake, "/lib/xrpcode/config.json")).toBe("{}");
    expect(text(fake, "/lib/xrpcode/VERSION")).toBeNull();
    expect(text(fake, "/lib/xrpcode/start.py")).toBeNull();
  });
});

describe("generated service files", () => {
  it("SERVICE_FILES equals the files under robot/", () => {
    expect(SERVICE_FILES).toEqual(listServiceFiles());
  });

  it("the hash of robot/ equals robot/SERVICE_HASH (bump the version after editing robot/)", () => {
    const stored = readFileSync(join(__dirname, "../../../robot/SERVICE_HASH"), "utf8").trim();
    expect(hashServiceFiles()).toBe(stored);
  });

  it("SERVICE_VERSION matches the VERSION file", () => {
    expect(SERVICE_FILES.find((f) => f.path === "/lib/xrpcode/VERSION")?.content.trim()).toBe(SERVICE_VERSION);
  });
});
