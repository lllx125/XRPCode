import { describe, expect, it } from "vitest";
import { findCli, type FindEnv } from "../../../app/src/agent/spawn-cli";

/** An environment whose file system contains exactly `files`. */
function env(platform: NodeJS.Platform, path: string, files: string[]): FindEnv {
  return { platform, path, pathExt: ".COM;.EXE;.BAT;.CMD", exists: async (f) => files.includes(f) };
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
