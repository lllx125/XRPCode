// Unauthenticated GitHub access for the repo sync (specs/coding-panel.md -> "github.ts").
// GitHub's API and raw host allow CORS requests without credentials, so only public
// repositories work from the website. Unauthenticated limit: 60 API requests/hour/IP.

const API = "https://api.github.com";
const RAW = "https://raw.githubusercontent.com";

export interface RepoRef {
  owner: string;
  repo: string;
  /** null = the repository's default branch. */
  branch: string | null;
  /** Subfolder inside the repo, no leading/trailing `/`; `""` = whole repo. */
  root: string;
}

const NAME = /^[A-Za-z0-9_.-]+$/;

/** Parses the repository links people paste; `null` when it is not a GitHub repository. */
export function parseRepoUrl(input: string): RepoRef | null {
  let s = input.trim();
  if (s === "") return null;
  const ssh = /^git@github\.com:(.+)$/.exec(s);
  if (ssh) s = ssh[1];
  else {
    const hadScheme = /^https?:\/\//.test(s);
    s = s.replace(/^https?:\/\//, "").replace(/^www\./, "");
    if (s.startsWith("github.com/")) s = s.slice("github.com/".length);
    else if (hadScheme) return null; // another host
  }
  const parts = s.split("/").filter((p) => p !== "");
  if (parts.length < 2) return null;
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/, "");
  if (!NAME.test(owner) || !NAME.test(repo)) return null;
  let branch: string | null = null;
  let root = "";
  if (parts[2] === "tree" && parts.length > 3) {
    branch = parts[3];
    root = parts.slice(4).join("/");
  } else if (parts.length > 2) {
    return null; // e.g. "gitlab.com/o/r" without a scheme
  }
  return { owner, repo, branch, root };
}

export type GitHubErrorCode = "not_found" | "rate_limited" | "too_large" | "network" | "bad_link" | "http";

export class GitHubError extends Error {
  constructor(
    public code: GitHubErrorCode,
    message: string,
    public status?: number,
    /** Epoch milliseconds when the rate limit resets (`rate_limited` only). */
    public resetAt?: number,
  ) {
    super(message);
    this.name = "GitHubError";
  }
}

/** Fetches `url`, mapping failures to `GitHubError`. */
async function request(url: string, accept = "application/vnd.github+json"): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: accept, "X-GitHub-Api-Version": "2022-11-28" } });
  } catch {
    throw new GitHubError("network", "Could not reach GitHub");
  }
  if (res.ok) return res;
  if (res.status === 404) throw new GitHubError("not_found", "Not found", 404);
  if ((res.status === 403 || res.status === 429) && res.headers.get("x-ratelimit-remaining") === "0") {
    const reset = Number(res.headers.get("x-ratelimit-reset") ?? 0) * 1000;
    throw new GitHubError("rate_limited", "Rate limited", res.status, reset);
  }
  throw new GitHubError("http", `GitHub error (${res.status})`, res.status);
}

/** Default branch and visibility of a repository. */
export async function getRepo(owner: string, repo: string): Promise<{ defaultBranch: string; private: boolean }> {
  const j = (await (await request(`${API}/repos/${owner}/${repo}`)).json()) as { default_branch: string; private: boolean };
  return { defaultBranch: j.default_branch, private: j.private };
}

const HEAD_TTL_MS = 60_000;
const headCache = new Map<string, { sha: string; at: number }>();

/** Empties the branch-head cache (tests). */
export function clearHeadCache(): void {
  headCache.clear();
}

/** Latest commit SHA of a branch; cached for 60 s unless `fresh`. */
export async function getBranchHead(owner: string, repo: string, branch: string, fresh = false): Promise<string> {
  const key = `${owner}/${repo}/${branch}`;
  const hit = headCache.get(key);
  if (!fresh && hit && Date.now() - hit.at < HEAD_TTL_MS) return hit.sha;
  const res = await request(
    `${API}/repos/${owner}/${repo}/commits/${encodeURIComponent(branch)}`,
    "application/vnd.github.sha",
  );
  const sha = (await res.text()).trim();
  headCache.set(key, { sha, at: Date.now() });
  return sha;
}

/** Every file (blob) of a commit's tree. */
export async function getTree(owner: string, repo: string, sha: string): Promise<{ path: string; sha: string; size: number }[]> {
  const j = (await (await request(`${API}/repos/${owner}/${repo}/git/trees/${sha}?recursive=1`)).json()) as {
    truncated?: boolean;
    tree: { path: string; type: string; sha: string; size?: number }[];
  };
  if (j.truncated) throw new GitHubError("too_large", "Tree too large");
  return j.tree.filter((e) => e.type === "blob").map((e) => ({ path: e.path, sha: e.sha, size: e.size ?? 0 }));
}

/** Raw bytes of one file at a commit. */
export async function getRawFile(owner: string, repo: string, sha: string, path: string): Promise<Uint8Array> {
  const url = `${RAW}/${owner}/${repo}/${sha}/${path.split("/").map(encodeURIComponent).join("/")}`;
  return new Uint8Array(await (await request(url, "*/*")).arrayBuffer());
}

/** A message for the user for any error thrown by this module. */
export function githubErrorMessage(e: unknown): string {
  if (e instanceof GitHubError) {
    switch (e.code) {
      case "not_found":
        return "Repository or branch not found. Without the XRPVibe app only public repositories work.";
      case "rate_limited": {
        const t = e.resetAt ? new Date(e.resetAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "later";
        return `GitHub's limit for this network was reached. Try again after ${t}.`;
      }
      case "too_large":
        return "This repository is too large to sync.";
      case "network":
        return "Could not reach GitHub. Check the internet connection.";
      case "bad_link":
        return "Not a GitHub repository link.";
      default:
        return `GitHub error (${e.status ?? "unknown"}).`;
    }
  }
  return e instanceof Error ? e.message : String(e);
}
