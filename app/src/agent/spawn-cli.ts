// Finds and starts the user's installed `codex` / `claude` command line tools.
import { execFile, type ChildProcess, type SpawnOptions } from "node:child_process";
import { stat } from "node:fs/promises";
import { posix, win32 } from "node:path";
import { spawn } from "cross-spawn";

/** Everything `findCli` reads from the machine; tests replace it. */
export interface FindEnv {
  platform: NodeJS.Platform;
  /** The `PATH` value to search. */
  path: string;
  /** Windows `PATHEXT` (e.g. `.COM;.EXE;.BAT;.CMD`). */
  pathExt: string;
  exists(file: string): Promise<boolean>;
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

/** The default environment: real fs, and the login shell's `PATH` on macOS. */
async function realEnv(): Promise<FindEnv> {
  if (knownPath === null) knownPath = process.platform === "darwin" ? await loginShellPath() : (process.env.PATH ?? "");
  return {
    platform: process.platform,
    path: knownPath,
    pathExt: process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD",
    exists: isFile,
  };
}

/**
 * Path of the CLI `name`, or `null`. `override` (a user setting) wins when it
 * exists. On Windows the search tries `PATHEXT` extensions (`codex.cmd`).
 */
export async function findCli(name: "codex" | "claude", override?: string | null, env?: FindEnv): Promise<string | null> {
  const e = env ?? (await realEnv());
  if (override && (await e.exists(override))) return override;
  const win = e.platform === "win32";
  const p = win ? win32 : posix;
  const exts = win ? e.pathExt.split(";").filter(Boolean).map((x) => x.toLowerCase()) : [""];
  for (const dir of e.path.split(win ? ";" : ":").filter(Boolean)) {
    for (const ext of exts) {
      const candidate = p.join(dir, name + ext);
      if (await e.exists(candidate)) return candidate;
    }
  }
  return null;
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
