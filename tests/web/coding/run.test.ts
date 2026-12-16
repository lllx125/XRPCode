// Run tests for web/src/coding/run.ts (specs/coding-panel.md -> run.test.ts, #156).
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RobotSession } from "@xrpcode/core";
import { runFile, type PanelContext } from "@/coding/run";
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
    ui: { alert: vi.fn(), confirmPower: vi.fn(async () => true), conflict: vi.fn() },
  };
}

describe("runFile (#156)", () => {
  beforeEach(() => useCodingStore.setState({ robots: {} }));

  it("runs the open file and never writes /main.py", async () => {
    const s = mockSession();
    const ctx = ctxWith(s);
    await runFile(ctx, "/drive.py");
    await runFile(ctx, "/prog.blocks");
    expect(s.run).toHaveBeenNthCalledWith(1, "/drive.py", expect.any(Function));
    expect(s.run).toHaveBeenNthCalledWith(2, "/prog.blocks", expect.any(Function));
    expect(s.writeFile).not.toHaveBeenCalled();
  });
});
