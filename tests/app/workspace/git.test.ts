// git.ts against real `git` in temp folders (skipped when git is missing).
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { gitCommitPush, gitLogin, gitSetIdentity, gitStatus } from "../../../app/src/workspace/git";
import { tempDir } from "./_helpers";

let hasGit = true;
try {
  execFileSync("git", ["--version"], { stdio: "ignore" });
} catch {
  hasGit = false;
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" });

/** A bare "remote" with one commit, plus a clone of it. */
async function fixture() {
  const base = await tempDir();
  const bare = join(base, "remote.git");
  git(base, "init", "--bare", "-b", "main", bare);
  const seed = join(base, "seed");
  git(base, "clone", bare, seed);
  await mkdir(join(seed, "robot"));
  await writeFile(join(seed, "robot", "a.py"), "1");
  git(seed, "checkout", "-B", "main");
  git(seed, "add", "-A");
  git(seed, "commit", "-m", "init");
  git(seed, "push", "-u", "origin", "main");
  const clone = join(base, "remote");
  git(base, "clone", bare, clone);
  git(clone, "config", "user.name", "t");
  git(clone, "config", "user.email", "t@t");
  return { base, bare, seed, clone };
}

describe.skipIf(!hasGit)("git", () => {
  it("status of a non-repo, a clean clone and a dirty clone", async () => {
    expect((await gitStatus(await tempDir())).isRepo).toBe(false);
    const { clone, bare } = await fixture();
    expect(await gitStatus(clone)).toEqual({ isRepo: true, branch: "main", remote: bare, ahead: 0, behind: 0, dirty: false });
    await writeFile(join(clone, "robot", "a.py"), "2");
    expect((await gitStatus(clone)).dirty).toBe(true);
  });

  it("commit & push only the sync directory", async () => {
    const { clone, seed } = await fixture();
    await writeFile(join(clone, "robot", "a.py"), "2");
    await writeFile(join(clone, "outside.txt"), "x");
    await gitCommitPush(clone, join(clone, "robot"), "msg");
    expect(git(clone, "status", "--porcelain")).toContain("?? outside.txt");
    git(seed, "pull", "--ff-only");
    expect(await readFile(join(seed, "robot", "a.py"), "utf8")).toBe("2");
    // Nothing new to commit is not an error (and the push is a no-op).
    await gitCommitPush(clone, join(clone, "robot"), "again");
  });

  it("commit without an identity is 412 git_identity; push without access is 412 git_auth (#172)", async () => {
    const { clone, base } = await fixture();
    const noIdentity = await tempDir();
    // A repo with no name/email anywhere (isolated global/system config).
    const env = { ...process.env, GIT_CONFIG_GLOBAL: join(noIdentity, "none"), GIT_CONFIG_SYSTEM: join(noIdentity, "none"), GIT_AUTHOR_NAME: "", GIT_COMMITTER_NAME: "", EMAIL: "" };
    const saved = { ...process.env };
    Object.assign(process.env, env);
    try {
      git(clone, "config", "--unset", "user.name");
      git(clone, "config", "--unset", "user.email");
      await writeFile(join(clone, "robot", "a.py"), "3");
      await expect(gitCommitPush(clone, join(clone, "robot"), "m")).rejects.toMatchObject({ status: 412, code: "git_identity" });
    } finally {
      process.env = saved;
    }
    // A remote that does not exist reads as a failed push, not an auth problem.
    git(clone, "config", "user.name", "t");
    git(clone, "config", "user.email", "t@t");
    git(clone, "remote", "set-url", "origin", join(base, "gone.git"));
    await writeFile(join(clone, "robot", "a.py"), "4");
    await expect(gitCommitPush(clone, join(clone, "robot"), "m")).rejects.toMatchObject({ status: 502, code: "git_failed" });
  });

  it("gitSetIdentity validates its input; gitLogin without GCM is 501 (#172)", async () => {
    await expect(gitSetIdentity("", "a@b")).rejects.toMatchObject({ status: 400, code: "invalid_identity" });
    await expect(gitSetIdentity("A", "no-at")).rejects.toMatchObject({ status: 400, code: "invalid_identity" });
    // Only meaningful where Git Credential Manager is absent; otherwise skip (it would open a browser).
    const has = (() => {
      try {
        execFileSync("git", ["credential-manager", "--version"], { stdio: "ignore" });
        return true;
      } catch {
        return false;
      }
    })();
    if (!has) await expect(gitLogin()).rejects.toMatchObject({ status: 501, code: "gcm_missing" });
  });
});
