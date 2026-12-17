import { beforeEach, describe, expect, it, vi } from "vitest";

// Everything main.ts wires together is replaced by spies.
const server = { start: vi.fn(), stop: vi.fn(async () => undefined), manager: {} };
const createServer = vi.fn(async () => server);
const loadSettings = vi.fn();
vi.mock("../../../app/src/server", () => ({ WEBSITE_ORIGIN: "https://xrpcode.cornellcuprobotics.com", PORT: 27823, createServer: (...a: unknown[]) => createServer(...(a as [])) }));
vi.mock("../../../app/src/settings", () => ({ loadSettings: (...a: unknown[]) => loadSettings(...a), saveSettings: vi.fn() }));
vi.mock("../../../app/src/paths", () => ({ setWorkspacesOverride: vi.fn() }));
vi.mock("../../../app/src/tray", () => ({ createTray: vi.fn() }));

const WEBSITE = "https://xrpcode.cornellcuprobotics.com";
const settings = (autostart = true) => ({ clientId: "x", autostart, devMode: false, extraOrigins: [], workspacesDir: null, codexPath: null });

// vi.resetModules() gives main.ts a fresh copy of the electron mock, so each run
// loads the mock itself, lets the test configure it (`setup`), then runs main.ts.
let el: typeof import("../electron-mock");

/** Imports a fresh copy of main.ts (which runs on import) and waits for it to settle. */
async function runMain(setup: (e: typeof el) => void = () => undefined) {
  vi.resetModules();
  el = await import("../electron-mock");
  setup(el);
  await import("../../../app/src/main");
  await new Promise((r) => setTimeout(r, 20));
  return el;
}

beforeEach(() => {
  server.start.mockReset().mockResolvedValue(undefined);
  createServer.mockClear();
  loadSettings.mockReset().mockResolvedValue({ settings: settings(), firstRun: false });
});

describe("main", () => {
  it("keeps the pre-rename data folder (userData = <appData>/XRPCode)", async () => {
    const { app } = await runMain();
    expect(app.setPath).toHaveBeenCalledWith("userData", expect.stringMatching(/electron-mock[\\/]appData[\\/]XRPCode$/));
  });

  it("quits without starting the server when the lock fails", async () => {
    const { app } = await runMain((e) => e.app.requestSingleInstanceLock.mockReturnValue(false));
    expect(app.quit).toHaveBeenCalled();
    expect(createServer).not.toHaveBeenCalled();
  });

  it("second-instance opens the website unless started from the URL scheme", async () => {
    const { app, shell } = await runMain();
    app.emit("second-instance", {}, ["XRPCode.exe"]);
    expect(shell.openExternal).toHaveBeenCalledWith(WEBSITE);
    shell.openExternal.mockClear();
    app.emit("second-instance", {}, ["XRPCode.exe", "xrpcode://open"]);
    expect(shell.openExternal).not.toHaveBeenCalled();
  });

  it("shows an error box and exits with 1 when the port is taken", async () => {
    server.start.mockRejectedValue(Object.assign(new Error("in use"), { code: "EADDRINUSE" }));
    const { app, dialog } = await runMain();
    expect(dialog.showErrorBox).toHaveBeenCalledWith("xrpVibe", "Port 27823 is used by another program.");
    expect(app.exit).toHaveBeenCalledWith(1);
  });

  it("opens the website on first run only", async () => {
    loadSettings.mockResolvedValue({ settings: settings(), firstRun: true });
    expect((await runMain()).shell.openExternal).toHaveBeenCalledWith(WEBSITE);
    loadSettings.mockResolvedValue({ settings: settings(), firstRun: false });
    expect((await runMain()).shell.openExternal).not.toHaveBeenCalled();
  });

  it("applies the autostart setting only when packaged", async () => {
    loadSettings.mockResolvedValue({ settings: settings(false), firstRun: false });
    expect((await runMain()).app.setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: false });
    expect((await runMain((e) => (e.app.isPackaged = false))).app.setLoginItemSettings).not.toHaveBeenCalled();
  });
});
