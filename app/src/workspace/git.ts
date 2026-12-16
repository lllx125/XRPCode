/**
 * Thin wrapper around the user's `git` for linked project folders
 * (see `specs/coding-panel.md` -> "app/src/workspace/git.ts").
 *
 * `git` is run with `execFile` (never a shell). It never prompts for a password
 * (`GIT_TERMINAL_PROMPT=0`); the user's credential helper / SSH agent still work.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { GitStatus } from "@xrpcode/core";
import { HttpError } from "../errors.js";

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Last `n` lines of `text`. */
function lastLines(text: string, n = 20): string {
  return text.trim().split(/\r?\n/).slice(-n).join("\n");
}

/** Runs `git <args>` in `cwd`; resolves with the exit code instead of throwing on a non-zero exit. */
function run(cwd: string, args: string[]): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      args,
      { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, timeout: 120_000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (!err) return resolve({ code: 0, stdout, stderr });
        const e = err as NodeJS.ErrnoException & { code?: number | string };
        if (e.code === "ENOENT") return reject(new HttpError(501, "git_missing", "Git is not installed"));
        resolve({ code: typeof e.code === "number" ? e.code : 1, stdout: stdout ?? "", stderr: stderr || e.message });
      },
    );
  });
}

/** Like `run`, but a non-zero exit becomes `HttpError(502, "git_failed")` with the last output lines. */
async function runOk(cwd: string, args: string[]): Promise<RunResult> {
  const r = await run(cwd, args);
  if (r.code !== 0) throw new HttpError(502, "git_failed", lastLines(r.stderr + r.stdout));
  return r;
}

const NOT_A_REPO: GitStatus = { isRepo: false, branch: null, remote: null, ahead: 0, behind: 0, dirty: false };

/** Branch, remote, ahead/behind and dirtiness of `dir`. No network access. */
export async function gitStatus(dir: string): Promise<GitStatus> {
  const inside = await run(dir, ["rev-parse", "--is-inside-work-tree"]);
  if (inside.code !== 0) return { ...NOT_A_REPO };

  const head = await run(dir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const remote = await run(dir, ["remote", "get-url", "origin"]);
  const porcelain = await run(dir, ["status", "--porcelain=v1", "--branch"]);

  let ahead = 0;
  let behind = 0;
  let dirty = false;
  for (const line of porcelain.stdout.split(/\r?\n/)) {
    if (line.startsWith("## ")) {
      ahead = Number(/ahead (\d+)/.exec(line)?.[1] ?? 0);
      behind = Number(/behind (\d+)/.exec(line)?.[1] ?? 0);
    } else if (line.trim() !== "") dirty = true;
  }
  return {
    isRepo: true,
    branch: head.code === 0 ? head.stdout.trim() || null : null,
    remote: remote.code === 0 ? remote.stdout.trim() || null : null,
    ahead,
    behind,
    dirty,
  };
}

/** `git pull --ff-only` (never creates a merge commit). */
export async function gitPull(dir: string): Promise<void> {
  await runOk(dir, ["pull", "--ff-only"]);
}

/** Commits every change under `syncDir` (absolute) with `message` and pushes. */
export async function gitCommitPush(dir: string, syncDir: string, message: string): Promise<void> {
  await runOk(dir, ["add", "-A", "--", syncDir]);
  const commit = await run(dir, ["commit", "-m", message]);
  // Exit 1 with "nothing to commit" just means there is nothing new to record.
  if (commit.code !== 0 && !/nothing (added )?to commit|no changes added/.test(commit.stdout + commit.stderr)) {
    throw new HttpError(502, "git_failed", lastLines(commit.stderr + commit.stdout));
  }
  await runOk(dir, ["push"]);
}

/** Clones `url` into `parent/<repo name>` and returns that folder. */
export async function gitClone(url: string, parent: string): Promise<string> {
  if (!existsSync(parent)) throw new HttpError(404, "not_found", "Parent folder does not exist");
  const name = url.replace(/\/+$/, "").replace(/\.git$/, "").split(/[/:]/).pop() || "repo";
  const target = join(parent, name);
  if (existsSync(target)) throw new HttpError(409, "exists", `${target} already exists`);
  await runOk(parent, ["clone", url, target]);
  return target;
}
