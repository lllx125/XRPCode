// Finds and starts the user's installed `codex` / `claude` command line tools.
import { execFile, type ChildProcess, type SpawnOptions } from "node:child_process";
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { posix, win32 } from "node:path";
import { spawn } from "cross-spawn";
import { appBinDir, cliVersion, CODEX_MIN_VERSION, compareVersions } from "./installers.js";

/** The command line tools the app can find. */
export type CliName = "codex" | "claude" | "agy";

/** Everything `findCli` reads from the machine; tests replace it. */
export interface FindEnv {
  platform: NodeJS.Platform;
  /** The `PATH` value to search. */
  path: string;
  /** Windows `PATHEXT` (e.g. `.COM;.EXE;.BAT;.CMD`). */
  pathExt: string;
  exists(file: string): Promise<boolean>;
  /** Folder of CLIs installed by the app itself (`appBinDir()`); searched after `PATH`. */
  appBin?: string;
  /** The user's home folder (default location of `agy` on macOS and of `claude` on both). */
  home?: string;
  /** Windows `%LOCALAPPDATA%` (default location of `agy.exe`). */
  localAppData?: string;
}

/** `PATH` used for every search and spawn (the login shell's on macOS). */
let knownPath: string | null = null;

async function isFile(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

/** Electron started from the Dock has a minimal `PATH`; ask the login shell once. */
async function loginShellPath(): Promise<string> {
  return new Promise((resolve) => {
    const shell = process.env.SHELL || "/bin/zsh";
    execFile(shell, ["-ilc", "echo $PATH"], { timeout: 5000 }, (err, stdout) => {
      const line = String(stdout ?? "").trim().split("\n").pop() ?? "";
      resolve(!err && line ? line : (process.env.PATH ?? ""));
    });
  });
}

/** `appBinDir()` needs Electron's data folder; outside the app (no Electron) there is none. */
function safeAppBin(): string | undefined {
  try {
    return appBinDir();
  } catch {
    return undefined;
  }
}

/** The default environment: real fs, and the login shell's `PATH` on macOS. */
async function realEnv(): Promise<FindEnv> {
  if (knownPath === null) knownPath = process.platform === "darwin" ? await loginShellPath() : (process.env.PATH ?? "");
  return {
    platform: process.platform,
    path: knownPath,
    pathExt: process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD",
    exists: isFile,
    appBin: safeAppBin(),
    home: homedir(),
    localAppData: process.env.LOCALAPPDATA,
  };
}

/**
 * Every copy of the CLI `name` found, best first: `override` (a user setting,
 * when it exists), the first hit on `PATH`, then the app's own install folder
 * and the installers' default locations (Electron's `PATH` is not refreshed by
 * an install, so a fresh `agy` may only be there). On Windows the search tries
 * `PATHEXT` extensions (`codex.cmd`).
 */
async function findAll(name: CliName, override: string | null | undefined, e: FindEnv): Promise<string[]> {
  const found: string[] = [];
  const add = (f: string) => {
    if (!found.includes(f)) found.push(f);
  };
  if (override && (await e.exists(override))) add(override);
  const win = e.platform === "win32";
  const p = win ? win32 : posix;
  const exts = win ? e.pathExt.split(";").filter(Boolean).map((x) => x.toLowerCase()) : [""];
  /** First existing `dir/name[ext]`. */
  const inDir = async (dir: string): Promise<string | null> => {
    for (const ext of exts) {
      const candidate = p.join(dir, name + ext);
      if (await e.exists(candidate)) return candidate;
    }
    return null;
  };
  for (const dir of e.path.split(win ? ";" : ":").filter(Boolean)) {
    const hit = await inDir(dir);
    if (hit) {
      add(hit);
      break;
    }
  }
  // Extra locations (#173).
  const extras: string[] = [];
  if (e.appBin) extras.push(e.appBin);
  if (name === "agy") {
    if (win && e.localAppData) extras.push(win32.join(e.localAppData, "agy", "bin"));
    if (e.platform === "darwin" && e.home) extras.push(posix.join(e.home, ".local", "bin"));
  }
  if (name === "claude" && e.home) {
    // Anthropic's native installer puts Claude Code in ~/.local/bin on both systems.
    extras.push(win ? win32.join(e.home, ".local", "bin") : posix.join(e.home, ".local", "bin"));
  }
  for (const dir of extras) {
    const hit = await inDir(dir);
    if (hit) add(hit);
  }
  return found;
}

/** Path of the CLI `name` (see `findAll` for the search order), or `null`. */
export async function findCli(name: CliName, override?: string | null, env?: FindEnv): Promise<string | null> {
  const e = env ?? (await realEnv());
  return (await findAll(name, override, e))[0] ?? null;
}

/**
 * The Codex to use: the first copy found whose version is at least
 * `CODEX_MIN_VERSION`; when none is new enough, the first found (the caller
 * then reports `needsUpdate`). `null` when there is none.
 */
export async function findCodex(
  override?: string | null,
  env?: FindEnv,
  versionOf: (path: string) => Promise<string | null> = cliVersion,
): Promise<{ path: string; version: string } | null> {
  const e = env ?? (await realEnv());
  const candidates = await findAll("codex", override, e);
  let first: { path: string; version: string } | null = null;
  for (const path of candidates) {
    // A copy that does not report a version is treated as very old.
    const version = (await versionOf(path)) ?? "0.0.0";
    if (compareVersions(version, CODEX_MIN_VERSION) >= 0) return { path, version };
    first ??= { path, version };
  }
  return first;
}

/**
 * Starts `path` with `cross-spawn` (Windows `.cmd` shims work without
 * `shell: true` and with correct quoting), using the `PATH` found by `findCli`.
 */
export function spawnCli(path: string, args: string[], opts: SpawnOptions = {}): ChildProcess {
  const env = { ...process.env, ...opts.env };
  // Only macOS needs the login shell's PATH (on Windows the variable is `Path` and already right).
  if (process.platform === "darwin" && knownPath !== null) env.PATH = knownPath;
  return spawn(path, args, { ...opts, env });
}
