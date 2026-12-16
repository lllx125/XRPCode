// Tests for launcher.ts (specs/xrp-local.md -> launcher.test.ts, issue #156).
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ReplRobotSession } from "@xrpcode/core";
import {
  MAIN_LAUNCHER,
  STARTER_FILE,
  ensureStartLauncher,
  parseOfficialLauncher,
  startFileFor,
} from "../../../web/src/xrp-local/launcher";
import { FakeRobot, type FakeRobotOptions } from "../../core/connection/fake-robot";
import { buildOfficial } from "./official-launcher";

async function setup(opts: FakeRobotOptions = {}) {
  const fake = new FakeRobot({ kind: "usb", ...opts });
  await fake.transport.open();
  return { fake, session: new ReplRobotSession(fake.transport) };
}
const text = (fake: FakeRobot, p: string) => new TextDecoder().decode(fake.files.get(p)!);

describe("ensureStartLauncher", () => {
  it("converts an official launcher with no start file, then is idempotent", async () => {
    const { fake, session } = await setup({ files: { "/main.py": buildOfficial("/first.py"), "/first.py": "print(1)" } });
    const r = await ensureStartLauncher(session);
    expect(r.changed).toBe(true);
    expect(r.message).toContain("/first.py");
    expect(text(fake, "/start.py")).toBe(startFileFor("/first.py"));
    expect(text(fake, "/main.py")).toBe(MAIN_LAUNCHER);
    const again = await ensureStartLauncher(session);
    expect(again).toEqual({ changed: false, message: null });
  });

  it("keeps an existing /start.blocks", async () => {
    const { fake, session } = await setup({ files: { "/main.py": buildOfficial("/first.py"), "/start.blocks": "x" } });
    await ensureStartLauncher(session);
    expect(fake.files.has("/start.py")).toBe(false);
    expect(text(fake, "/start.blocks")).toBe("x");
    expect(text(fake, "/main.py")).toBe(MAIN_LAUNCHER);
  });

  it("moves a user /main.py to /start.py, or /main_old.py / /main_old2.py", async () => {
    const a = await setup({ files: { "/main.py": 'print("hi")' } });
    await ensureStartLauncher(a.session);
    expect(text(a.fake, "/start.py")).toBe('print("hi")');
    expect(text(a.fake, "/main.py")).toBe(MAIN_LAUNCHER);
    const b = await setup({ files: { "/main.py": 'print("hi")', "/start.py": "s" } });
    await ensureStartLauncher(b.session);
    expect(text(b.fake, "/main_old.py")).toBe('print("hi")');
    expect(text(b.fake, "/start.py")).toBe("s");
    const c = await setup({ files: { "/main.py": 'print("hi")', "/start.py": "s", "/main_old.py": "o" } });
    await ensureStartLauncher(c.session);
    expect(text(c.fake, "/main_old2.py")).toBe('print("hi")');
    expect(text(c.fake, "/main_old.py")).toBe("o");
  });

  it("writes the starter file on a fresh robot without a message", async () => {
    const { fake, session } = await setup();
    const r = await ensureStartLauncher(session);
    expect(r).toEqual({ changed: true, message: null });
    expect(text(fake, "/start.py")).toBe(STARTER_FILE);
    // #161: the starter explains itself, Arduino-style, and is all comments.
    expect(STARTER_FILE).toContain("runs every time the robot turns on");
    expect(STARTER_FILE.trim().split("\n").every((line) => line.startsWith("#"))).toBe(true);
  });

  it("rewrites an older launcher version and leaves start files alone", async () => {
    const old = MAIN_LAUNCHER.replace("xrpcode-main 1", "xrpcode-main 0");
    const { fake, session } = await setup({ files: { "/main.py": old, "/start.py": "s" } });
    const r = await ensureStartLauncher(session);
    expect(r).toEqual({ changed: true, message: null });
    expect(text(fake, "/main.py")).toBe(MAIN_LAUNCHER);
    expect(text(fake, "/start.py")).toBe("s");
  });
});

describe("parseOfficialLauncher", () => {
  it("parses official launchers", () => {
    expect(parseOfficialLauncher(buildOfficial("/drive.py"))).toBe("/drive.py");
    expect(parseOfficialLauncher(buildOfficial("/it's.py"))).toBe("/it's.py");
    expect(parseOfficialLauncher(buildOfficial("/lib/x.py"))).toBe("/lib/x.py");
  });
  it("rejects other text", () => {
    expect(parseOfficialLauncher("print(1)")).toBeNull();
    expect(parseOfficialLauncher(MAIN_LAUNCHER)).toBeNull();
  });
});

describe("MAIN_LAUNCHER", () => {
  it("has the expected parts", () => {
    for (const s of ["xrpcode-main", "os.dupterm(None, 0)", "/lib/ble/isrunning", "start.py", "start.blocks", "import XRPLib.resetbot"]) {
      expect(MAIN_LAUNCHER).toContain(s);
    }
  });
  it("compiles as Python", () => {
    const dir = mkdtempSync(join(tmpdir(), "launcher-"));
    const f = join(dir, "main.py");
    writeFileSync(f, MAIN_LAUNCHER);
    try {
      execFileSync("python3", ["-I", "-c", "import sys; compile(open(sys.argv[1]).read(), 'main.py', 'exec')", f]);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return; // python3 missing: skip
      throw e;
    }
  });
});
