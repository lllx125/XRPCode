import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChildProcess } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setPathsForTests } from "../../../app/src/paths";
import {
  appBinDir,
  cliVersion,
  codexAssetName,
  compareVersions,
  installAntigravity,
  installClaudeCode,
  installCodex,
} from "../../../app/src/agent/installers";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "installers-"));
  setPathsForTests(root);
});
afterEach(() => {
  setPathsForTests(null);
  rmSync(root, { recursive: true, force: true });
});

/** A fake GitHub: the release JSON lists `assets`; every download returns `body`. */
function fakeFetch(assets: string[], body = "BINARY") {
  const calls: string[] = [];
  const impl = (async (url: string) => {
    calls.push(String(url));
    if (String(url).includes("api.github.com")) {
      const json = { assets: assets.map((name) => ({ name, browser_download_url: `https://dl.test/${name}` })) };
      return { ok: true, status: 200, json: async () => json };
    }
    return { ok: true, status: 200, arrayBuffer: async () => Buffer.from(body) };
  }) as unknown as typeof fetch;
  return { impl, calls };
}

/** A fake child process that ends with `code` after the next tick. */
function fakeChild(code: number, output = ""): ChildProcess {
  const c = new EventEmitter() as ChildProcess;
  c.stdout = new EventEmitter() as never;
  c.stderr = new EventEmitter() as never;
  c.kill = vi.fn() as never;
  setTimeout(() => {
    if (output) c.stdout!.emit("data", output);
    c.emit("close", code);
  }, 1);
  return c;
}

const versionOk = async () => "0.170.0";

describe("codexAssetName and compareVersions", () => {
  it("maps the four supported computers and rejects the rest", () => {
    expect(codexAssetName("win32", "x64")).toBe("codex-x86_64-pc-windows-msvc.exe");
    expect(codexAssetName("win32", "arm64")).toBe("codex-aarch64-pc-windows-msvc.exe");
    expect(codexAssetName("darwin", "x64")).toBe("codex-x86_64-apple-darwin.tar.gz");
    expect(codexAssetName("darwin", "arm64")).toBe("codex-aarch64-apple-darwin.tar.gz");
    expect(codexAssetName("linux", "x64")).toBeNull();
    expect(codexAssetName("win32", "ia32")).toBeNull();
  });

  it("compares versions numerically", () => {
    expect(compareVersions("0.166.0", "0.166.0")).toBe(0);
    expect(compareVersions("0.9.0", "0.10.0")).toBe(-1);
    expect(compareVersions("1.0.0", "0.999.9")).toBe(1);
    expect(compareVersions("1.2", "1.2.0")).toBe(0);
  });
});

describe("installCodex", () => {
  it("win32: downloads the right asset to codex.exe and replaces an older copy", async () => {
    const f = fakeFetch(["codex-aarch64-pc-windows-msvc.exe", "codex-x86_64-pc-windows-msvc.exe"]);
    const bin = appBinDir();
    const target = join(bin, "codex.exe");
    await installCodex({ fetch: f.impl, platform: "win32", arch: "x64", cliVersion: versionOk });
    expect(readFileSync(target, "utf8")).toBe("BINARY");
    expect(f.calls).toContain("https://dl.test/codex-x86_64-pc-windows-msvc.exe");
    writeFileSync(target, "OLD");
    const second = fakeFetch(["codex-x86_64-pc-windows-msvc.exe"], "NEW");
    expect(await installCodex({ fetch: second.impl, platform: "win32", arch: "x64", cliVersion: versionOk })).toBe(target);
    expect(readFileSync(target, "utf8")).toBe("NEW");
  });

  it("a release without the asset is 502 install_failed", async () => {
    const f = fakeFetch(["codex-x86_64-apple-darwin.tar.gz"]);
    await expect(installCodex({ fetch: f.impl, platform: "win32", arch: "x64", cliVersion: versionOk })).rejects.toMatchObject({
      status: 502,
      code: "install_failed",
      message: "No Codex download for this computer",
    });
  });

  it("two concurrent calls share one download", async () => {
    const f = fakeFetch(["codex-x86_64-pc-windows-msvc.exe"]);
    const deps = { fetch: f.impl, platform: "win32" as const, arch: "x64", cliVersion: versionOk };
    const [a, b] = await Promise.all([installCodex(deps), installCodex(deps)]);
    expect(a).toBe(b);
    expect(f.calls.filter((u) => u.includes("api.github.com"))).toHaveLength(1);
  });

  it("darwin: unpacks with tar and makes the file executable", async () => {
    const f = fakeFetch(["codex-aarch64-apple-darwin.tar.gz"]);
    const spawn = vi.fn((cmd: string, args: string[]) => {
      // Stand in for `tar -xzf <file> -C <dir>`: drop the extracted binary in <dir>.
      expect(cmd).toBe("tar");
      expect(args.slice(0, 2)).toEqual(["-xzf", expect.stringContaining(".download-")]);
      writeFileSync(join(args[3], "codex-aarch64-apple-darwin"), "MACBIN");
      return fakeChild(0);
    });
    const path = await installCodex({ fetch: f.impl, platform: "darwin", arch: "arm64", spawn: spawn as never, cliVersion: versionOk });
    expect(path).toBe(join(appBinDir(), "codex"));
    expect(readFileSync(path, "utf8")).toBe("MACBIN");
    expect(statSync(path).mode & 0o777).toBe(0o755);
    expect(existsSync(join(appBinDir(), ".download-x"))).toBe(false);
  });

  it("a binary that does not start is install_failed", async () => {
    const f = fakeFetch(["codex-x86_64-pc-windows-msvc.exe"]);
    await expect(
      installCodex({ fetch: f.impl, platform: "win32", arch: "x64", cliVersion: async () => null }),
    ).rejects.toMatchObject({ code: "install_failed" });
  });
});

describe("installAntigravity", () => {
  it("runs the PowerShell installer on Windows", async () => {
    const spawn = vi.fn(() => fakeChild(0));
    await installAntigravity({ platform: "win32", spawn: spawn as never, findAgy: async () => null });
    expect(spawn).toHaveBeenCalledWith(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "irm https://antigravity.google/cli/install.ps1 | iex"],
      expect.objectContaining({ windowsHide: true }),
    );
  });

  it("runs the bash installer on macOS", async () => {
    const spawn = vi.fn(() => fakeChild(0));
    await installAntigravity({ platform: "darwin", spawn: spawn as never, findAgy: async () => null });
    expect(spawn).toHaveBeenCalledWith("/bin/bash", ["-c", "curl -fsSL https://antigravity.google/cli/install.sh | bash"], expect.anything());
  });

  it("runs `agy update` when agy is already installed", async () => {
    const spawn = vi.fn(() => fakeChild(0));
    await installAntigravity({ platform: "win32", spawn: spawn as never, findAgy: async () => "C:\\agy.exe" });
    expect(spawn).toHaveBeenCalledWith("C:\\agy.exe", ["update"], expect.anything());
  });

  it("a non-zero exit is install_failed with the output tail", async () => {
    const out = Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n");
    const spawn = vi.fn(() => fakeChild(1, out));
    const err = await installAntigravity({ platform: "darwin", spawn: spawn as never, findAgy: async () => null }).catch((e) => e);
    expect(err).toMatchObject({ status: 502, code: "install_failed" });
    expect(err.message).toContain("line 29");
    expect(err.message).not.toContain("line 5\n");
  });
});

// #173: Claude Code is never bundled; the app runs Anthropic's installer on one click.
describe("installClaudeCode", () => {
  it("runs the PowerShell installer on Windows", async () => {
    const spawn = vi.fn(() => fakeChild(0));
    await installClaudeCode({ platform: "win32", spawn: spawn as never, findClaude: async () => null });
    expect(spawn).toHaveBeenCalledWith(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "irm https://claude.ai/install.ps1 | iex"],
      expect.objectContaining({ windowsHide: true }),
    );
  });

  it("runs the bash installer on macOS", async () => {
    const spawn = vi.fn(() => fakeChild(0));
    await installClaudeCode({ platform: "darwin", spawn: spawn as never, findClaude: async () => null });
    expect(spawn).toHaveBeenCalledWith("/bin/bash", ["-c", "curl -fsSL https://claude.ai/install.sh | bash"], expect.anything());
  });

  it("runs `claude update` when an older Claude Code is installed", async () => {
    const spawn = vi.fn(() => fakeChild(0));
    await installClaudeCode({ platform: "darwin", spawn: spawn as never, findClaude: async () => "/u/.local/bin/claude" });
    expect(spawn).toHaveBeenCalledWith("/u/.local/bin/claude", ["update"], expect.anything());
  });

  it("a non-zero exit is install_failed", async () => {
    const spawn = vi.fn(() => fakeChild(1, "boom"));
    await expect(
      installClaudeCode({ platform: "win32", spawn: spawn as never, findClaude: async () => null }),
    ).rejects.toMatchObject({ status: 502, code: "install_failed" });
  });
});

describe("cliVersion", () => {
  it.skipIf(process.platform === "win32")("runs an unchanged file only once (#177)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cli-version-"));
    const cli = join(dir, "cli");
    const runs = join(dir, "runs");
    const install = (v: string) => writeFileSync(cli, `#!/bin/sh\necho x >> "${runs}"\necho "cli ${v}"\n`, { mode: 0o755 });
    install("1.2.3");
    expect(await cliVersion(cli)).toBe("1.2.3");
    expect(await cliVersion(cli)).toBe("1.2.3");
    expect(readFileSync(runs, "utf8")).toBe("x\n");
    install("1.2.10"); // an update changes the file
    expect(await cliVersion(cli)).toBe("1.2.10");
    rmSync(dir, { recursive: true, force: true });
  });
});
