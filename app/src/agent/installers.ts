// One-click installs of the agent CLIs (#173), so setup never needs a terminal.
// Every download comes over HTTPS from the vendor's official location only:
//   - Codex: the latest GitHub release of openai/codex (a single binary).
//   - Antigravity: Google's official installer script (`agy` self-updates later).
import type { ChildProcess, SpawnOptions } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmod, mkdir, mkdtemp, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { HttpError } from "../errors.js";
import { dataDir } from "../paths.js";
import { findCli, spawnCli } from "./spawn-cli.js";

/** Oldest Codex whose app-server protocol this app was written against. */
export const CODEX_MIN_VERSION = "0.166.0";
/**
 * Oldest Claude Code the Agent SDK in app/package.json works with (its bundled-CLI line is
 * 2.1.x). Raise it together with the SDK.
 */
export const CLAUDE_MIN_VERSION = "2.1.0";

const CODEX_RELEASE_URL = "https://api.github.com/repos/openai/codex/releases/latest";
const ANTIGRAVITY_WINDOWS_COMMAND = "irm https://antigravity.google/cli/install.ps1 | iex";
const ANTIGRAVITY_MAC_COMMAND = "curl -fsSL https://antigravity.google/cli/install.sh | bash";
const INSTALLER_TIMEOUT_MS = 5 * 60_000;

/** Folder where the app installs the CLIs it downloads itself (`<data>/agent/bin`). */
export function appBinDir(): string {
  return join(dataDir(), "agent", "bin");
}

/** Version by path + modification time + size, so status polls start no process (#177). */
const versions = new Map<string, string>();

/** The first `x.y.z` printed by `<path> --version`, or `null`; remembered until the file changes. */
export async function cliVersion(path: string): Promise<string | null> {
  const file = await stat(path).catch(() => null);
  const key = file && `${path}|${file.mtimeMs}|${file.size}`;
  const known = key ? versions.get(key) : undefined;
  if (known) return known;
  const version = await runVersion(path);
  if (key && version) versions.set(key, version); // a failure is tried again
  return version;
}

/** Runs `<path> --version` (10 s). */
function runVersion(path: string): Promise<string | null> {
  return new Promise((resolve) => {
    let out = "";
    let child: ChildProcess;
    try {
      child = spawnCli(path, ["--version"], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    } catch {
      resolve(null);
      return;
    }
    const timer = setTimeout(() => child.kill(), 10_000);
    child.stdout?.on("data", (d) => (out += d));
    child.stderr?.on("data", (d) => (out += d));
    child.on("error", () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.on("close", () => {
      clearTimeout(timer);
      resolve(/\d+\.\d+\.\d+/.exec(out)?.[0] ?? null);
    });
  });
}

/** Numeric, part-by-part comparison of dotted versions (`1.10.0` > `1.9.0`). */
export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/** Name of the Codex release asset for a computer, or `null` when there is none. */
export function codexAssetName(platform: NodeJS.Platform, arch: string): string | null {
  if (platform === "win32" && arch === "x64") return "codex-x86_64-pc-windows-msvc.exe";
  if (platform === "win32" && arch === "arm64") return "codex-aarch64-pc-windows-msvc.exe";
  if (platform === "darwin" && arch === "x64") return "codex-x86_64-apple-darwin.tar.gz";
  if (platform === "darwin" && arch === "arm64") return "codex-aarch64-apple-darwin.tar.gz";
  return null;
}

/** Whether the app can install Antigravity on this platform. */
export function canInstallAntigravity(platform: NodeJS.Platform = process.platform): boolean {
  return platform === "win32" || platform === "darwin";
}

type Spawn = (cmd: string, args: string[], opts: SpawnOptions) => ChildProcess;

export interface InstallCodexDeps {
  fetch: typeof fetch;
  platform: NodeJS.Platform;
  arch: string;
  /** Used for `tar` on macOS. */
  spawn: Spawn;
  /** Checks the installed binary runs; replaceable because tests install fake files. */
  cliVersion: (path: string) => Promise<string | null>;
}

export interface InstallAntigravityDeps {
  platform: NodeJS.Platform;
  spawn: Spawn;
  /** Path of an already installed `agy`, or `null`. */
  findAgy: () => Promise<string | null>;
}

/** Running install jobs by CLI; a second call while one runs returns the same promise. */
const jobs = new Map<"codex" | "agy" | "claude", Promise<unknown>>();

function shared<T>(key: "codex" | "agy" | "claude", start: () => Promise<T>): Promise<T> {
  const running = jobs.get(key);
  if (running) return running as Promise<T>;
  const job = start().finally(() => jobs.delete(key));
  jobs.set(key, job);
  return job;
}

/** Runs a command to completion; resolves with its exit code and combined output. */
export function runToEnd(spawn: Spawn, cmd: string, args: string[], opts: SpawnOptions, timeoutMs: number): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve) => {
    let output = "";
    const child = spawn(cmd, args, { ...opts, stdio: ["ignore", "pipe", "pipe"] });
    const timer = setTimeout(() => {
      output += "\nTimed out";
      child.kill();
    }, timeoutMs);
    child.stdout?.on("data", (d) => (output += d));
    child.stderr?.on("data", (d) => (output += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ code: null, output: output + e.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });
}

/**
 * Downloads the newest Codex release asset for this computer into
 * `appBinDir()` (also used to update an older copy) and returns the path of
 * the executable. Errors are `HttpError(502, "install_failed")`.
 */
export function installCodex(deps?: Partial<InstallCodexDeps>): Promise<string> {
  const d: InstallCodexDeps = { fetch, platform: process.platform, arch: process.arch, spawn: spawnCli, cliVersion, ...deps };
  return shared("codex", async () => {
    try {
      return await doInstallCodex(d);
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(502, "install_failed", (e as Error).message || "Could not install Codex");
    }
  });
}

async function doInstallCodex(d: InstallCodexDeps): Promise<string> {
  const assetName = codexAssetName(d.platform, d.arch);
  if (!assetName) throw new HttpError(502, "install_failed", "No Codex download for this computer");

  const release = await d.fetch(CODEX_RELEASE_URL, { headers: { Accept: "application/vnd.github+json" } });
  if (!release.ok) throw new HttpError(502, "install_failed", `GitHub answered ${release.status} while looking for Codex`);
  const assets = ((await release.json()) as { assets?: { name: string; browser_download_url: string }[] }).assets ?? [];
  const asset = assets.find((a) => a.name === assetName);
  if (!asset) throw new HttpError(502, "install_failed", "No Codex download for this computer");

  const bin = appBinDir();
  await mkdir(bin, { recursive: true });
  const download = join(bin, `.download-${randomBytes(6).toString("hex")}`);
  let extractDir: string | null = null;
  try {
    const res = await d.fetch(asset.browser_download_url);
    if (!res.ok) throw new HttpError(502, "install_failed", `Download failed (${res.status})`);
    await writeFile(download, Buffer.from(await res.arrayBuffer()));

    const target = join(bin, d.platform === "win32" ? "codex.exe" : "codex");
    if (assetName.endsWith(".tar.gz")) {
      // macOS always has `tar`; the archive holds one file (the binary).
      extractDir = await mkdtemp(join(bin, ".extract-"));
      const tar = await runToEnd(d.spawn, "tar", ["-xzf", download, "-C", extractDir], {}, 60_000);
      if (tar.code !== 0) throw new HttpError(502, "install_failed", `Could not unpack Codex: ${tar.output.trim().slice(-200)}`);
      const files = await readdir(extractDir);
      if (files.length !== 1) throw new HttpError(502, "install_failed", "Unexpected Codex archive");
      await rename(join(extractDir, files[0]), target); // rename over an older copy is atomic
      await chmod(target, 0o755);
    } else {
      await rename(download, target);
    }
    if (!(await d.cliVersion(target))) throw new HttpError(502, "install_failed", "The downloaded Codex does not start");
    return target;
  } finally {
    await rm(download, { force: true });
    if (extractDir) await rm(extractDir, { recursive: true, force: true });
  }
}

/**
 * Installs Antigravity's `agy` with Google's official installer script, or
 * runs `agy update` when it is already installed. No window is shown.
 */
export function installAntigravity(deps?: Partial<InstallAntigravityDeps>): Promise<void> {
  const d: InstallAntigravityDeps = { platform: process.platform, spawn: spawnCli, findAgy: () => findCli("agy"), ...deps };
  return shared("agy", async () => {
    const existing = await d.findAgy();
    let cmd: string;
    let args: string[];
    if (existing) {
      cmd = existing;
      args = ["update"];
    } else if (d.platform === "win32") {
      cmd = "powershell.exe";
      args = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ANTIGRAVITY_WINDOWS_COMMAND];
    } else if (d.platform === "darwin") {
      cmd = "/bin/bash";
      args = ["-c", ANTIGRAVITY_MAC_COMMAND];
    } else {
      throw new HttpError(400, "not_installable", "Antigravity cannot be installed from here on this computer");
    }
    const r = await runToEnd(d.spawn, cmd, args, { windowsHide: true }, INSTALLER_TIMEOUT_MS);
    if (r.code !== 0) {
      const tail = r.output.trim().split(/\r?\n/).slice(-20).join("\n");
      throw new HttpError(502, "install_failed", tail || "The Antigravity installer failed");
    }
  });
}

/** Anthropic's official native Claude Code installers (#173). */
const CLAUDE_WINDOWS_COMMAND = "irm https://claude.ai/install.ps1 | iex";
const CLAUDE_MAC_COMMAND = "curl -fsSL https://claude.ai/install.sh | bash";

export interface InstallClaudeDeps {
  platform: NodeJS.Platform;
  spawn: typeof spawnCli;
  findClaude(): Promise<string | null>;
}

/**
 * Installs Claude Code with Anthropic's official installer, or runs `claude update` when an
 * (older) Claude Code is already installed. Same rules as `installAntigravity`.
 */
export function installClaudeCode(deps?: Partial<InstallClaudeDeps>): Promise<void> {
  const d: InstallClaudeDeps = { platform: process.platform, spawn: spawnCli, findClaude: () => findCli("claude"), ...deps };
  return shared("claude", async () => {
    const existing = await d.findClaude();
    let cmd: string;
    let args: string[];
    if (existing) {
      cmd = existing;
      args = ["update"];
    } else if (d.platform === "win32") {
      cmd = "powershell.exe";
      args = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", CLAUDE_WINDOWS_COMMAND];
    } else if (d.platform === "darwin") {
      cmd = "/bin/bash";
      args = ["-c", CLAUDE_MAC_COMMAND];
    } else {
      throw new HttpError(400, "not_installable", "Claude Code cannot be installed from here on this computer");
    }
    const r = await runToEnd(d.spawn, cmd, args, { windowsHide: true }, INSTALLER_TIMEOUT_MS);
    if (r.code !== 0) {
      const tail = r.output.trim().split(/\r?\n/).slice(-20).join("\n");
      throw new HttpError(502, "install_failed", tail || "The Claude Code installer failed");
    }
  });
}
