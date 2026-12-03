// Where the app keeps its files. Electron is imported lazily so unit tests can
// redirect everything to a temp folder with `setPathsForTests` and never load it.
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** When set (tests only), all directories live below this folder. */
let testRoot: string | null = null;

/** Optional override of the workspaces folder (set from `Settings.workspacesDir`). */
let workspacesOverride: string | null = null;

/** Redirects data, log and workspace directories to `<root>/{data,logs,workspaces}`. */
export function setPathsForTests(root: string | null): void {
  testRoot = root;
}

/** Called by the shell once settings are loaded so `workspacesDir()` honours the user's choice. */
export function setWorkspacesOverride(dir: string | null): void {
  workspacesOverride = dir;
}

/** Creates the folder (and parents) on first use and returns it. */
function ensure(dir: string): string {
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Loads Electron's `app` only when it is really needed (never in tests). */
function electronPath(name: "userData" | "logs"): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { app } = require("electron") as typeof import("electron");
  return app.getPath(name);
}

/** App state: settings, known robots, chats, ... (`%APPDATA%\XRPCode`, `~/Library/Application Support/XRPCode`). */
export function dataDir(): string {
  return ensure(testRoot ? join(testRoot, "data") : electronPath("userData"));
}

/** Log folder (`xrpcode.log` lives here). */
export function logDir(): string {
  return ensure(testRoot ? join(testRoot, "logs") : electronPath("logs"));
}

/** Visible folder with one sub-folder per robot (Coding Panel). */
export function workspacesDir(): string {
  if (testRoot) return ensure(join(testRoot, "workspaces"));
  return ensure(workspacesOverride ?? join(homedir(), "XRPCode"));
}
