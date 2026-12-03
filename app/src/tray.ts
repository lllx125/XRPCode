// Tray / menu-bar icon: the app's only visible UI (the website is the real UI).
import { join } from "node:path";
import { Menu, Tray, app, nativeImage, shell } from "electron";
import { RELEASES_PAGE_URL, WEBSITE_ORIGIN } from "./constants.js";
import { logDir, workspacesDir } from "./paths.js";
import type { Settings } from "./settings.js";
import * as updates from "./updates.js";

export interface TrayDeps {
  manager: {
    summaries(): Array<{ id: string | null; name: string | null; best: string | null; connection: { transport: string; state: string } | null }>;
    /** Optional change subscription; the menu is rebuilt (at most every 2 s) on events. */
    addListener?(cb: (e: unknown) => void): () => void;
  };
  settings: Settings;
  saveSettings(s: Settings): Promise<void>;
  onQuit(): void;
}

/** Minimum time between two menu rebuilds. */
const REBUILD_MS = 2_000;

/** One line per robot: "name (transport, state)". */
function robotLabel(s: ReturnType<TrayDeps["manager"]["summaries"]>[number]): string {
  const name = s.name ?? s.id ?? "unknown robot";
  return s.connection ? `${name} (${s.connection.transport}, ${s.connection.state})` : `${name} (not connected)`;
}

export function createTray(deps: TrayDeps): Tray {
  // `assets/` sits next to `dist/` both in development and inside the packaged app.
  const iconFile = process.platform === "darwin" ? "iconTemplate.png" : "icon.png";
  const image = nativeImage.createFromPath(join(__dirname, "..", "assets", iconFile));
  if (process.platform === "darwin") image.setTemplateImage(true);
  const tray = new Tray(image);
  tray.setToolTip("XRPCode");

  const buildMenu = () => {
    const robots = deps.manager.summaries();
    const update = updates.latest();
    return Menu.buildFromTemplate([
      { label: "Open XRPCode", click: () => void shell.openExternal(WEBSITE_ORIGIN) },
      {
        label: "Robots",
        submenu: robots.length ? robots.map((r) => ({ label: robotLabel(r), enabled: false })) : [{ label: "No robots found", enabled: false }],
      },
      { label: "Open workspaces folder", click: () => void shell.openPath(workspacesDir()) },
      {
        label: "Start at login",
        type: "checkbox",
        checked: deps.settings.autostart,
        click: (item) => {
          deps.settings.autostart = item.checked;
          if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: item.checked });
          void deps.saveSettings(deps.settings);
        },
      },
      ...(update ? [{ label: `Update available: v${update.version}`, click: () => void shell.openExternal(update.url || RELEASES_PAGE_URL) }] : []),
      { label: "Open log folder", click: () => void shell.openPath(logDir()) },
      { type: "separator" as const },
      { label: "Quit", click: () => deps.onQuit() },
    ]);
  };

  // Rebuild now, on manager events, and as a slow fallback; never more than every 2 s.
  let last = 0;
  let pending: NodeJS.Timeout | null = null;
  const rebuild = () => {
    const wait = last + REBUILD_MS - Date.now();
    if (wait > 0) {
      pending ??= setTimeout(() => {
        pending = null;
        rebuild();
      }, wait);
      return;
    }
    last = Date.now();
    tray.setContextMenu(buildMenu());
  };
  rebuild();
  deps.manager.addListener?.(rebuild);
  setInterval(rebuild, 10_000).unref();
  return tray;
}
