// The app settings file (`<dataDir>/settings.json`).
import { randomBytes } from "node:crypto";
import { dataDir } from "./paths.js";
import { readJsonFile, writeJsonFile } from "./json-file.js";

export interface Settings {
  /** Random 128-bit hex id; the app's Wi-Fi lease id shared by all browser windows. */
  clientId: string;
  /** Start the app when the user logs in. */
  autostart: boolean;
  /** Also accept the Vite dev-server origins. */
  devMode: boolean;
  /** Extra allowed browser origins. */
  extraOrigins: string[];
  /** Overrides `~/XRPCode` for the robot workspaces. */
  workspacesDir: string | null;
  /** Path of the Codex executable, if the user set one. */
  codexPath: string | null;
}

const defaultPath = () => dataDir() + "/settings.json";

/**
 * Loads the settings, filling missing fields with defaults. `firstRun` is true
 * when the file did not exist (or was corrupt), in which case it is created
 * with a fresh `clientId`.
 */
export async function loadSettings(path: string = defaultPath()): Promise<{ settings: Settings; firstRun: boolean }> {
  const stored = await readJsonFile<Partial<Settings> | null>(path, null);
  const hasId = typeof stored?.clientId === "string" && /^[0-9a-f]{32}$/.test(stored.clientId);
  const settings: Settings = {
    clientId: hasId ? stored!.clientId! : randomBytes(16).toString("hex"),
    autostart: stored?.autostart ?? true,
    devMode: stored?.devMode ?? false,
    extraOrigins: stored?.extraOrigins ?? [],
    workspacesDir: stored?.workspacesDir ?? null,
    codexPath: stored?.codexPath ?? null,
  };
  if (!hasId) await saveSettings(settings, path);
  return { settings, firstRun: !hasId };
}

export async function saveSettings(s: Settings, path: string = defaultPath()): Promise<void> {
  await writeJsonFile(path, s);
}
