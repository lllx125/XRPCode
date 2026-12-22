// Repo mode: copies a public GitHub repository (or a subfolder) onto the robot
// (specs/coding-panel.md -> "Repo mode (#157)" -> "repo-sync.ts").
// The robot only stores `/lib/xrpcode/repo.json`; everything else is plain files.
import { createIgnoreMatcher, isSystemPath, type DirEntry, type RobotSession } from "@xrpcode/core";
import { RobotFileSource, parentOf } from "../file-source";
import { GitHubError, getBranchHead, getRawFile, getRepo, getTree, githubErrorMessage, parseRepoUrl } from "./github";
import { gitBlobSha } from "./sha1";

/** The link file, inside XRP local's system folder (read-only in the tree, never synced or backed up). */
export const REPO_FILE = "/lib/xrpcode/repo.json";

/** Largest file Sync copies (the robot has little memory and a slow link). */
const MAX_FILE_BYTES = 1024 * 1024;

/** Files downloaded from GitHub ahead of the one being written to the robot. */
const DOWNLOAD_AHEAD = 4;

export interface RepoLink {
  version: 1;
  /** Normalized `https://github.com/<o>/<r>`. */
  url: string;
  owner: string;
  repo: string;
  branch: string;
  root: string;
  /** Last synced commit (null right after linking). */
  commit: string | null;
  /** Robot path -> Git blob SHA of every file the last Sync wrote or found identical. */
  files: Record<string, string>;
  [extra: string]: unknown;
}

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/** The link of this robot, or `null` (no file, bad JSON or missing fields = custom code). */
export async function readRepoLink(session: RobotSession): Promise<RepoLink | null> {
  let data: Uint8Array;
  try {
    data = await session.readFile(REPO_FILE);
  } catch {
    return null;
  }
  try {
    const j = JSON.parse(decoder.decode(data)) as Partial<RepoLink>;
    if (typeof j.owner !== "string" || typeof j.repo !== "string" || typeof j.branch !== "string") return null;
    return { commit: null, files: {}, root: "", url: `https://github.com/${j.owner}/${j.repo}`, ...j, version: 1 } as RepoLink;
  } catch {
    return null;
  }
}

export async function writeRepoLink(session: RobotSession, link: RepoLink): Promise<void> {
  // RobotFileSource.write creates `/lib` and `/lib/xrpcode` when missing.
  await new RobotFileSource(session).write(REPO_FILE, encoder.encode(JSON.stringify(link, null, 2)));
}

/** Removes the link; the robot's files stay. */
export async function unlinkRepo(session: RobotSession): Promise<void> {
  await session.remove(REPO_FILE);
}

/** Robot path of a repo path, or `null` when it lies outside the linked subfolder. */
export function robotPathFor(link: Pick<RepoLink, "root">, repoPath: string): string | null {
  if (link.root === "") return "/" + repoPath;
  if (!repoPath.startsWith(link.root + "/")) return null;
  return "/" + repoPath.slice(link.root.length + 1);
}

export type RepoCheck =
  | { state: "custom" }
  | { state: "up_to_date"; link: RepoLink; head: string }
  | { state: "update_available"; link: RepoLink; head: string }
  | { state: "error"; link: RepoLink; message: string };

/** Compares the linked commit with the branch head. Reads only `REPO_FILE` from the robot. */
export async function checkRepo(session: RobotSession): Promise<RepoCheck> {
  const link = await readRepoLink(session);
  if (!link) return { state: "custom" };
  try {
    const head = await getBranchHead(link.owner, link.repo, link.branch);
    return { state: head === link.commit ? "up_to_date" : "update_available", link, head };
  } catch (e) {
    return { state: "error", link, message: githubErrorMessage(e) };
  }
}

export interface SyncPlan {
  link: RepoLink;
  head: string;
  writes: { path: string; repoPath: string; sha: string }[];
  deletes: string[];
  overwrites: string[];
  skipped: { path: string; reason: "system" | "too_large" }[];
  /** Every candidate robot path -> tree SHA (becomes `link.files`). */
  files: Record<string, string>;
}

/**
 * Hashes the robot files in `paths` that exist (one `listDir` per folder involved).
 * A file with `unchanged(path) = <sha>` (the repo did not change it since the last Sync)
 * is not read, because reads are slow: that SHA is reported for it.
 */
async function hashRobotFiles(session: RobotSession, paths: string[], unchanged: (path: string) => string | null): Promise<Map<string, string>> {
  const byDir = new Map<string, string[]>();
  for (const p of paths) {
    const dir = parentOf(p);
    byDir.set(dir, [...(byDir.get(dir) ?? []), p]);
  }
  const out = new Map<string, string>();
  for (const [dir, files] of byDir) {
    let entries: DirEntry[];
    try {
      entries = await session.listDir(dir);
    } catch {
      continue; // folder missing: none of its files exist
    }
    const present = new Set(entries.filter((e) => e.type === "file").map((e) => e.name));
    for (const p of files) {
      if (present.has(p.slice(p.lastIndexOf("/") + 1))) out.set(p, unchanged(p) ?? gitBlobSha(await session.readFile(p)));
    }
  }
  return out;
}

/** Works out what Sync would change, without touching the robot. */
export async function planSync(session: RobotSession, link: RepoLink): Promise<SyncPlan> {
  const { owner, repo } = link;
  const head = await getBranchHead(owner, repo, link.branch, true);
  const tree = await getTree(owner, repo, head);

  // `.xrpignore` of the linked root, if the repo has one.
  const ignoreRepoPath = link.root ? `${link.root}/.xrpignore` : ".xrpignore";
  const xrpignore = tree.some((t) => t.path === ignoreRepoPath)
    ? decoder.decode(await getRawFile(owner, repo, head, ignoreRepoPath))
    : null;
  const ignored = createIgnoreMatcher(xrpignore);

  const skipped: SyncPlan["skipped"] = [];
  const candidates: { path: string; repoPath: string; sha: string }[] = [];
  for (const blob of tree) {
    const path = robotPathFor(link, blob.path);
    if (path === null || ignored(path.slice(1), false)) continue;
    if (isSystemPath(path)) skipped.push({ path, reason: "system" });
    else if (blob.size > MAX_FILE_BYTES) skipped.push({ path, reason: "too_large" });
    else candidates.push({ path, repoPath: blob.path, sha: blob.sha });
  }

  const treeSha = new Map(candidates.map((c) => [c.path, c.sha]));
  const robotHash = await hashRobotFiles(session, [...new Set([...treeSha.keys(), ...Object.keys(link.files)])], (p) => {
    const sha = treeSha.get(p);
    return sha !== undefined && sha === link.files[p] ? sha : null;
  });

  const writes: SyncPlan["writes"] = [];
  const overwrites: string[] = [];
  const files: Record<string, string> = {};
  for (const c of candidates) {
    files[c.path] = c.sha;
    const have = robotHash.get(c.path);
    if (have === c.sha) continue;
    writes.push(c);
    // Existing robot file that is not what the last Sync wrote: the user's own work.
    if (have !== undefined && link.files[c.path] !== have) overwrites.push(c.path);
  }

  const deletes: string[] = [];
  for (const [path, sha] of Object.entries(link.files)) {
    if (path in files) continue;
    if (robotHash.get(path) === sha) deletes.push(path); // an edited file is kept and forgotten
  }
  return { link, head, writes, deletes, overwrites, skipped, files };
}

/** Executes a plan; the link file is written last so an interrupted Sync is redone. */
export async function applySync(
  session: RobotSession,
  plan: SyncPlan,
  onProgress?: (done: number, total: number) => void,
): Promise<{ written: number; deleted: number }> {
  const source = new RobotFileSource(session);
  const total = plan.writes.length + plan.deletes.length;
  let done = 0;
  // Downloads run up to DOWNLOAD_AHEAD files ahead of the one being written.
  const downloads: Promise<Uint8Array>[] = [];
  const download = (i: number) => {
    if (i >= plan.writes.length) return;
    const p = getRawFile(plan.link.owner, plan.link.repo, plan.head, plan.writes[i].repoPath);
    p.catch(() => undefined); // reported when its turn to be written comes
    downloads[i] = p;
  };
  for (let i = 0; i <= DOWNLOAD_AHEAD; i++) download(i);
  for (const [i, w] of plan.writes.entries()) {
    await source.write(w.path, await downloads[i]);
    delete downloads[i]; // free the file's memory
    onProgress?.(++done, total);
    download(i + DOWNLOAD_AHEAD + 1);
  }
  for (const path of plan.deletes) {
    await session.remove(path);
    onProgress?.(++done, total);
  }
  await writeRepoLink(session, { ...plan.link, commit: plan.head, files: plan.files });
  return { written: plan.writes.length, deleted: plan.deletes.length };
}

/** Links the robot to a repository (nothing is copied yet). */
export async function linkRepo(session: RobotSession, input: string, branch?: string, root?: string): Promise<RepoLink> {
  const ref = parseRepoUrl(input);
  if (!ref) throw new GitHubError("bad_link", "Not a GitHub repository link.");
  const chosen = branch?.trim() || ref.branch || (await getRepo(ref.owner, ref.repo)).defaultBranch;
  await getBranchHead(ref.owner, ref.repo, chosen, true); // verifies the branch exists
  const previous = await readRepoLink(session);
  const same = previous?.owner === ref.owner && previous.repo === ref.repo;
  const link: RepoLink = {
    version: 1,
    url: `https://github.com/${ref.owner}/${ref.repo}`,
    owner: ref.owner,
    repo: ref.repo,
    branch: chosen,
    root: (root?.trim() || ref.root).replace(/^\/+|\/+$/g, ""),
    commit: null,
    files: same ? previous.files : {},
  };
  await writeRepoLink(session, link);
  return link;
}
