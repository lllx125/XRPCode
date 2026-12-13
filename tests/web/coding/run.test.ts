// Run-on-boot parity tests for web/src/coding/run.ts (specs/coding-panel.md -> #19).
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RobotSession } from "@xrpcode/core";
import { buildMainLauncher, runFile, type PanelContext } from "@/coding/run";
import { useCodingStore } from "@/coding/store";
import { MemorySource } from "./memory-source";

vi.mock("@/robot-setup/power", () => ({ checkPower: async () => "ok" }));

function mockSession(): RobotSession & { writeFile: ReturnType<typeof vi.fn>; run: ReturnType<typeof vi.fn> } {
  return {
    transportKind: "usb",
    running: false,
    info: vi.fn(),
    refreshInfo: vi.fn(),
    exec: vi.fn(),
    run: vi.fn(async () => ({ stdout: "", stderr: "" })),
    stop: vi.fn(),
    listDir: vi.fn(),
    readFile: vi.fn(),
    writeFile: vi.fn(async () => undefined),
    deleteFile: vi.fn(),
    mkdir: vi.fn(),
    onConsole: () => () => undefined,
    consoleWrite: vi.fn(),
    sendXpp: vi.fn(),
    onXpp: () => () => undefined,
    onXppActive: () => () => undefined,
    identify: vi.fn(),
    close: vi.fn(),
  } as unknown as RobotSession & { writeFile: ReturnType<typeof vi.fn>; run: ReturnType<typeof vi.fn> };
}

function ctxWith(session: RobotSession): PanelContext {
  return {
    robotKey: "r1",
    mode: "browser",
    robotId: null,
    session,
    source: new MemorySource({ "/drive.py": "print(1)", "/prog.blocks": "print(2)", "/main.py": "print(3)" }),
    ui: {
      alert: vi.fn(),
      confirmPower: vi.fn(async () => true),
      conflict: vi.fn(),
    },
  };
}

describe("buildMainLauncher (#19)", () => {
  it("matches XRPWeb's /main.py launcher structure", () => {
    const code = buildMainLauncher("/drive.py");
    expect(code).toContain("os.dupterm(None, 0)");
    expect(code).toContain("import ble.blerepl");
    expect(code).toContain("FILE_PATH = '/lib/ble/isrunning'");
    expect(code).toContain("with open('/drive.py', mode='r') as exfile:");
    expect(code).toContain("compile(code, 'drive.py', 'exec')");
    expect(code).toContain("import XRPLib.resetbot");
  });
});

describe("runFile run-on-boot (#19)", () => {
  beforeEach(() => useCodingStore.setState({ robots: {} }));

  it("writes /main.py once per path per session, rewrites on path or session change, and supports .blocks", async () => {
    const s1 = mockSession();
    const ctx = ctxWith(s1);

    await runFile(ctx, "/drive.py");
    expect(s1.writeFile).toHaveBeenCalledTimes(1);
    const [writtenPath, writtenBytes] = s1.writeFile.mock.calls[0];
    expect(writtenPath).toBe("/main.py");
    expect(new TextDecoder().decode(writtenBytes)).toBe(buildMainLauncher("/drive.py"));
    expect(s1.run).toHaveBeenCalledWith("/drive.py", expect.any(Function));

    // Running the same file again on the same session skips rewriting /main.py.
    await runFile(ctx, "/drive.py");
    expect(s1.writeFile).toHaveBeenCalledTimes(1);
    expect(s1.run).toHaveBeenCalledTimes(2);

    // Running a .blocks file updates /main.py to launch that .blocks file.
    await runFile(ctx, "/prog.blocks");
    expect(s1.writeFile).toHaveBeenCalledTimes(2);
    expect(new TextDecoder().decode(s1.writeFile.mock.calls[1][1])).toBe(buildMainLauncher("/prog.blocks"));

    // A new session resets the cache and writes /main.py again.
    const s2 = mockSession();
    await runFile(ctxWith(s2), "/prog.blocks");
    expect(s2.writeFile).toHaveBeenCalledTimes(1);
  });

  it("does not overwrite /main.py when running /main.py itself", async () => {
    const s = mockSession();
    await runFile(ctxWith(s), "/main.py");
    expect(s.writeFile).not.toHaveBeenCalled();
    expect(s.run).toHaveBeenCalledWith("/main.py", expect.any(Function));
  });
});
