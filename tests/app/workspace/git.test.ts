// git.ts against real `git` in temp folders (skipped when git is missing).
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { gitClone, gitCommitPush, gitPull, gitStatus } from "../../../app/src/workspace/git";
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
  const clone = await gitClone(bare, base);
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

  it("pull fast-forwards", async () => {
    const { clone, seed } = await fixture();
    await writeFile(join(seed, "robot", "b.py"), "b");
    git(seed, "add", "-A");
    git(seed, "commit", "-m", "b");
    git(seed, "push");
    expect((await gitStatus(clone)).behind).toBe(0); // no fetch yet
    await gitPull(clone);
    expect(await readFile(join(clone, "robot", "b.py"), "utf8")).toBe("b");
  });

  it("clone into an existing target is 409; a failing command is 502 with stderr", async () => {
    const { base, bare, clone } = await fixture();
    await expect(gitClone(bare, base)).rejects.toMatchObject({ status: 409, code: "exists" });
    await expect(gitClone(join(base, "missing.git"), await tempDir())).rejects.toMatchObject({ status: 502, code: "git_failed" });
    await expect(gitPull(join(clone, "robot"))).resolves.toBeUndefined(); // subfolder of a repo still works
    const plain = await tempDir();
    await expect(gitPull(plain)).rejects.toMatchObject({ status: 502, code: "git_failed" });
  });
});
