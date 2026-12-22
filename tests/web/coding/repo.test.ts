// Repo mode (#157): sha1, GitHub access (mocked fetch) and repo-sync on a FakeRobot.
import { ReplRobotSession } from "@xrpcode/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeRobot } from "../../core/connection/fake-robot";
import { GitHubError, clearHeadCache, getBranchHead, getTree, parseRepoUrl } from "@/coding/repo/github";
import { REPO_FILE, applySync, checkRepo, linkRepo, planSync, readRepoLink, writeRepoLink, type RepoLink } from "@/coding/repo/repo-sync";
import { gitBlobSha, sha1Hex } from "@/coding/repo/sha1";

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

describe("sha1", () => {
  it("matches the FIPS vectors and the Git blob id, without crypto.subtle", () => {
    vi.stubGlobal("crypto", { subtle: undefined });
    expect(sha1Hex(enc(""))).toBe("da39a3ee5e6b4b0d3255bfef95601890afd80709");
    expect(sha1Hex(enc("abc"))).toBe("a9993e364706816aba3e25717850c26c9cd0d89d");
    expect(sha1Hex(enc("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"))).toBe("84983e441c3bd26ebaae4aa1f95129e5e54670f1");
    expect(gitBlobSha(enc("hello\n"))).toBe("ce013625030ba8dba906f756967f9e9ca394464a");
    vi.unstubAllGlobals();
  });
});

describe("parseRepoUrl", () => {
  it("accepts the usual forms", () => {
    const plain = { owner: "o", repo: "r", branch: null, root: "" };
    for (const s of ["https://github.com/o/r", "github.com/o/r.git", "git@github.com:o/r.git", "o/r", " https://www.github.com/o/r/ "]) {
      expect(parseRepoUrl(s), s).toEqual(plain);
    }
    expect(parseRepoUrl("https://github.com/o/r/tree/dev/robot/src")).toEqual({ owner: "o", repo: "r", branch: "dev", root: "robot/src" });
    expect(parseRepoUrl("https://gitlab.com/o/r")).toBeNull();
    expect(parseRepoUrl("o")).toBeNull();
  });
});

/** Mocked GitHub: a tree, blobs by repo path, and counters. */
interface Remote {
  head: string;
  files: Record<string, string>;
  calls: string[];
}

function mockGitHub(remote: Remote) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      remote.calls.push(url);
      const u = new URL(url);
      if (u.hostname === "raw.githubusercontent.com") {
        const path = decodeURIComponent(u.pathname.split("/").slice(4).join("/"));
        return path in remote.files ? new Response(remote.files[path]) : new Response("", { status: 404 });
      }
      if (u.pathname.includes("/commits/")) return new Response(remote.head);
      if (u.pathname.includes("/git/trees/")) {
        const tree = Object.entries(remote.files).map(([path, text]) => ({ path, type: "blob", sha: gitBlobSha(enc(text)), size: text.length }));
        return Response.json({ truncated: false, tree });
      }
      if (u.pathname === "/repos/o/r") return Response.json({ default_branch: "main", private: false });
      return new Response("", { status: 404 });
    }),
  );
}

async function robot(files: Record<string, string> = {}) {
  const fake = new FakeRobot({ files });
  await fake.transport.open();
  return { fake, session: new ReplRobotSession(fake.transport) };
}

const link = (over: Partial<RepoLink> = {}): RepoLink => ({
  version: 1, url: "https://github.com/o/r", owner: "o", repo: "r", branch: "main", root: "robot", commit: null, files: {}, ...over,
});

beforeEach(() => clearHeadCache());
afterEach(() => vi.unstubAllGlobals());

describe("github.ts", () => {
  it("maps errors and caches the branch head", async () => {
    const fetchMock = vi.fn(async () => new Response("", { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(getBranchHead("o", "r", "main")).rejects.toMatchObject({ code: "not_found" });

    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1700000000" } })));
    const e = await getBranchHead("o", "r", "main").catch((x) => x);
    expect(e).toBeInstanceOf(GitHubError);
    expect(e).toMatchObject({ code: "rate_limited", resetAt: 1700000000000 });

    const remote: Remote = { head: "abc", files: {}, calls: [] };
    mockGitHub(remote);
    expect(await getBranchHead("o", "r", "main")).toBe("abc");
    remote.head = "def";
    expect(await getBranchHead("o", "r", "main")).toBe("abc"); // cached
    expect(await getBranchHead("o", "r", "main", true)).toBe("def"); // fresh
  });

  it("a truncated tree is too_large", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ truncated: true, tree: [] })));
    await expect(getTree("o", "r", "x")).rejects.toMatchObject({ code: "too_large" });
  });
});

describe("checkRepo", () => {
  it("custom, up to date, update available, error; reads only the link file", async () => {
    const remote: Remote = { head: "h1", files: {}, calls: [] };
    mockGitHub(remote);
    const { fake, session } = await robot({ "/main.py": "x" });
    expect((await checkRepo(session)).state).toBe("custom");

    await writeRepoLink(session, link({ commit: "h1" }));
    expect((await checkRepo(session)).state).toBe("up_to_date");
    remote.head = "h2";
    clearHeadCache();
    expect((await checkRepo(session)).state).toBe("update_available");

    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    clearHeadCache();
    expect(await checkRepo(session)).toMatchObject({ state: "error", message: expect.stringContaining("Could not reach GitHub") });

    // Only the link file was ever read (system paths are not read by anything else).
    expect(fake.commands.filter((c) => c.includes("/main.py"))).toEqual([]);
  });
});

describe("planSync + applySync", () => {
  const files = { "robot/a.py": "a1", "robot/lib/b.py": "b1", "robot/main.py": "m", "README.md": "r" };

  it("first sync, second sync, deletions and robot edits", async () => {
    const remote: Remote = { head: "h1", files: { ...files }, calls: [] };
    mockGitHub(remote);
    const { fake, session } = await robot({ "/mine.py": "mine" });
    const first = await planSync(session, link());
    expect(first.writes.map((w) => w.path).sort()).toEqual(["/a.py", "/lib/b.py"]);
    expect(first.skipped).toEqual([{ path: "/main.py", reason: "system" }]);
    expect(first.overwrites).toEqual([]);
    expect(await applySync(session, first)).toEqual({ written: 2, deleted: 0 });
    expect(dec(fake.files.get("/a.py")!)).toBe("a1");
    expect(dec(fake.files.get("/lib/b.py")!)).toBe("b1");
    expect(fake.files.has("/main.py")).toBe(false);
    expect(dec(fake.files.get("/mine.py")!)).toBe("mine");
    const stored = (await readRepoLink(session))!;
    expect(stored.commit).toBe("h1");
    expect(stored.files).toEqual({ "/a.py": gitBlobSha(enc("a1")), "/lib/b.py": gitBlobSha(enc("b1")) });
    expect(fake.files.has(REPO_FILE)).toBe(true);

    // Unchanged head: nothing to do.
    const second = await planSync(session, stored);
    expect(second.writes).toEqual([]);
    expect(second.deletes).toEqual([]);

    // Files the repo did not change are not read back (#164), even when edited on the robot.
    const read = vi.spyOn(session, "readFile");
    fake.files.set("/a.py", enc("robot edit"));
    expect((await planSync(session, stored)).writes).toEqual([]);
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
    // One that is missing on the robot is written again.
    fake.files.delete("/a.py");
    expect((await planSync(session, stored)).writes.map((w) => w.path)).toEqual(["/a.py"]);

    // The repo deletes b.py: it is removed from the robot...
    delete remote.files["robot/lib/b.py"];
    const del = await planSync(session, stored);
    expect(del.deletes).toEqual(["/lib/b.py"]);
    // ...unless the robot edited it.
    fake.files.set("/lib/b.py", enc("edited"));
    expect((await planSync(session, stored)).deletes).toEqual([]);

    // A robot-edited a.py that the repo also changed is an overwrite.
    fake.files.set("/a.py", enc("robot edit"));
    remote.files["robot/a.py"] = "a2";
    const changed = await planSync(session, stored);
    expect(changed.writes.map((w) => w.path)).toContain("/a.py");
    expect(changed.overwrites).toEqual(["/a.py"]);
  });

  it("downloads up to 4 files ahead, writes in plan order (#165)", async () => {
    const names = ["a", "b", "c", "d", "e", "f", "g"].map((n) => `robot/${n}.py`);
    const remote: Remote = { head: "h1", files: Object.fromEntries(names.map((n) => [n, n])), calls: [] };
    mockGitHub(remote);
    const { fake, session } = await robot();
    const plan = await planSync(session, link());
    remote.calls.length = 0;
    const written: string[] = [];
    const real = session.writeFile.bind(session);
    vi.spyOn(session, "writeFile").mockImplementation(async (p, d) => {
      // The file being written plus at most 4 more were requested.
      if (p !== REPO_FILE) expect(remote.calls.length).toBe(Math.min(names.length, written.length + 5));
      written.push(p);
      await real(p, d);
    });
    expect(await applySync(session, plan)).toEqual({ written: 7, deleted: 0 });
    expect(written).toEqual([...plan.writes.map((w) => w.path), REPO_FILE]);
    expect(dec(fake.files.get("/g.py")!)).toBe("robot/g.py");
  });

  it("a failed download stops the Sync before the link file is written", async () => {
    const remote: Remote = { head: "h1", files: { "robot/a.py": "a", "robot/b.py": "b" }, calls: [] };
    mockGitHub(remote);
    const { fake, session } = await robot();
    const plan = await planSync(session, link());
    delete remote.files["robot/b.py"];
    await expect(applySync(session, plan)).rejects.toBeInstanceOf(GitHubError);
    expect(fake.files.has("/a.py")).toBe(true);
    expect(fake.files.has(REPO_FILE)).toBe(false);
  });

  it("an existing robot file before the first sync is an overwrite; .xrpignore drops files", async () => {
    const remote: Remote = { head: "h1", files: { "robot/a.py": "a1", "robot/notes.md": "n", "robot/.xrpignore": "*.md\n" }, calls: [] };
    mockGitHub(remote);
    const { session } = await robot({ "/a.py": "old" });
    const plan = await planSync(session, link());
    expect(plan.overwrites).toEqual(["/a.py"]);
    expect(plan.writes.map((w) => w.path)).toEqual(["/a.py"]);
  });
});

describe("linkRepo", () => {
  it("uses the default branch and rejects non-GitHub links", async () => {
    mockGitHub({ head: "h1", files: {}, calls: [] });
    const { session } = await robot();
    const l = await linkRepo(session, "o/r");
    expect(l).toMatchObject({ owner: "o", repo: "r", branch: "main", root: "", commit: null, files: {} });
    expect(await readRepoLink(session)).toMatchObject({ branch: "main" });
    await expect(linkRepo(session, "https://gitlab.com/o/r")).rejects.toBeInstanceOf(GitHubError);
  });
});
