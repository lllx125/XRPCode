// Electron main process. There are no windows: the app is a background service
// with a tray icon; the website is the UI.
import { join } from "node:path";
import { app, dialog, shell } from "electron";
import { WEBSITE_ORIGIN, PORT, createServer, type AppServer } from "./server.js";
import { loadSettings, saveSettings } from "./settings.js";
import { setWorkspacesOverride } from "./paths.js";
import { createTray } from "./tray.js";
import { installWebSocket } from "./connection/websocket-polyfill.js";

const URL_SCHEME = "xrpcode";

/** True when an argv/URL came from the `xrpcode://` scheme (the website is already open). */
const isSchemeStart = (args: string[]) => args.some((a) => a.startsWith(`${URL_SCHEME}://`));

async function main(): Promise<void> {
  // Electron's main process has no WebSocket; the Wi-Fi connection needs one (#170).
  installWebSocket();

  // 0. Keep the data folder from before the rename to xrpVibe (settings, robots, chats,
  //    folder links). Electron derives `userData` from the product name, so pin it.
  app.setPath("userData", join(app.getPath("appData"), "XRPCode"));

  // 1. Only one instance; a second start just pokes the first one.
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }

  // 2. A second start opens the website unless it came from the URL scheme.
  app.on("second-instance", (_event, argv) => {
    if (!isSchemeStart(argv)) void shell.openExternal(WEBSITE_ORIGIN);
  });
  // macOS delivers scheme URLs here; the content is ignored in v1.
  app.on("open-url", (event) => event.preventDefault());

  // 3. Register xrpcode:// (Windows: per-user registry; macOS: Info.plist from the builder).
  app.setAsDefaultProtocolClient(URL_SCHEME);

  // No windows ever exist, so closing "all" of them must not quit.
  app.on("window-all-closed", () => undefined);

  await app.whenReady();

  // 4. Settings and start at login.
  const { settings, firstRun } = await loadSettings();
  setWorkspacesOverride(settings.workspacesDir);
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: settings.autostart });

  // 5. Local API server.
  let server: AppServer;
  try {
    server = await createServer(settings);
    await server.start();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EADDRINUSE") {
      dialog.showErrorBox("xrpVibe", `Port ${PORT} is used by another program.`);
    } else {
      dialog.showErrorBox("xrpVibe", `xrpVibe could not start: ${(e as Error).message}`);
    }
    app.exit(1);
    return;
  }

  // 8. Quit: wait for the server to stop its modules first.
  let stopping = false;
  app.on("before-quit", (event) => {
    if (stopping) return;
    event.preventDefault();
    stopping = true;
    void server.stop().finally(() => app.quit());
  });

  // 6. Tray.
  createTray({
    manager: server.manager as never,
    settings,
    saveSettings: (s) => saveSettings(s),
    onQuit: () => app.quit(),
  });

  // 7. Only the very first start opens the website; later (and login) starts are silent.
  if (firstRun) void shell.openExternal(WEBSITE_ORIGIN);
}

void main();
