import { describe, expect, it } from "vitest";
import { findCli, findCodex, type FindEnv } from "../../../app/src/agent/spawn-cli";

/** An environment whose file system contains exactly `files`. */
function env(platform: NodeJS.Platform, path: string, files: string[], extra: Partial<FindEnv> = {}): FindEnv {
  return { platform, path, pathExt: ".COM;.EXE;.BAT;.CMD", exists: async (f) => files.includes(f), ...extra };
}

describe("findCli", () => {
  it("finds a .cmd shim on a Windows-style PATH", async () => {
    const e = env("win32", "C:\\bin;C:\\npm", ["C:\\npm\\codex.cmd"]);
    expect(await findCli("codex", null, e)).toBe("C:\\npm\\codex.cmd");
  });

  it("searches PATH on posix", async () => {
    const e = env("linux", "/usr/bin:/opt/bin", ["/opt/bin/claude"]);
    expect(await findCli("claude", null, e)).toBe("/opt/bin/claude");
    expect(await findCli("codex", null, e)).toBeNull();
  });

  it("uses an existing override first, ignores a missing one", async () => {
    const e = env("linux", "/usr/bin", ["/usr/bin/codex", "/custom/codex"]);
    expect(await findCli("codex", "/custom/codex", e)).toBe("/custom/codex");
    expect(await findCli("codex", "/gone/codex", e)).toBe("/usr/bin/codex");
  });
});

describe("findCli extra locations (#173)", () => {
  it("falls back to the app's own bin folder for every CLI", async () => {
    const e = env("linux", "/usr/bin", ["/data/agent/bin/codex"], { appBin: "/data/agent/bin" });
    expect(await findCli("codex", null, e)).toBe("/data/agent/bin/codex");
  });

  it("finds agy in the Windows installer's default folder", async () => {
    const f = "C:\\Users\\a\\AppData\\Local\\agy\\bin\\agy.exe";
    const e = env("win32", "C:\\bin", [f], { localAppData: "C:\\Users\\a\\AppData\\Local" });
    expect(await findCli("agy", null, e)).toBe(f);
  });

  it("finds agy in ~/.local/bin on macOS, but not on Linux", async () => {
    const files = ["/Users/a/.local/bin/agy"];
    expect(await findCli("agy", null, env("darwin", "/usr/bin", files, { home: "/Users/a" }))).toBe(files[0]);
    expect(await findCli("agy", null, env("linux", "/usr/bin", files, { home: "/Users/a" }))).toBeNull();
  });

  it("PATH wins over the extra folders", async () => {
    const e = env("linux", "/opt/bin", ["/opt/bin/agy", "/data/bin/agy"], { appBin: "/data/bin" });
    expect(await findCli("agy", null, e)).toBe("/opt/bin/agy");
  });
});

describe("findCodex", () => {
  const versions: Record<string, string | null> = {
    "/old/codex": "0.150.0",
    "/data/bin/codex": "0.170.0",
    "/older/codex": "0.140.0",
    "/broken/codex": null,
  };
  const versionOf = async (p: string) => versions[p] ?? null;

  it("prefers a new-enough copy over an older one found first", async () => {
    const e = env("linux", "/old", ["/old/codex", "/data/bin/codex"], { appBin: "/data/bin" });
    expect(await findCodex(null, e, versionOf)).toEqual({ path: "/data/bin/codex", version: "0.170.0" });
  });

  it("returns the first copy when none is new enough", async () => {
    const e = env("linux", "/old", ["/old/codex", "/older/codex"], { appBin: "/older" });
    expect(await findCodex(null, e, versionOf)).toEqual({ path: "/old/codex", version: "0.150.0" });
  });

  it("treats a copy that reports no version as very old, and null when nothing is found", async () => {
    expect(await findCodex(null, env("linux", "/broken", ["/broken/codex"]), versionOf)).toEqual({ path: "/broken/codex", version: "0.0.0" });
    expect(await findCodex(null, env("linux", "/none", []), versionOf)).toBeNull();
  });
});
