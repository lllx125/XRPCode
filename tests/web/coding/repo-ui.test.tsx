// RepoBar and its dialogs with repo-sync and the workspace client mocked (#157).
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sync = vi.hoisted(() => ({
  checkRepo: vi.fn(),
  linkRepo: vi.fn(),
  planSync: vi.fn(),
  applySync: vi.fn(),
  unlinkRepo: vi.fn(),
  writeRepoLink: vi.fn(),
}));
vi.mock("@/coding/repo/repo-sync", () => sync);
const client = vi.hoisted(() => ({ gitStatus: vi.fn(), gitPull: vi.fn(), gitPush: vi.fn(), info: vi.fn() }));
vi.mock("@/coding/workspace-client", () => ({ workspaceClient: client }));

import { RepoBar } from "@/coding/repo/RepoBar";
import { linkUrl } from "@/coding/repo/RepoDialogs";

const session = { running: false };
const robot = { slug: "xrp", summary: null, session, state: "connected", robotId: "r1" } as never;
const link = { version: 1, url: "https://github.com/o/r", owner: "o", repo: "r", branch: "main", root: "", commit: "a", files: {} };
const plan = (overwrites: string[] = []) => ({
  link,
  head: "abcdef1234",
  writes: [{ path: "/a.py", repoPath: "a.py", sha: "s" }],
  deletes: [],
  overwrites,
  skipped: [],
  files: {},
});

const bar = (props: Partial<{ readOnly: boolean; appMode: boolean }> = {}, onSynced = vi.fn()) =>
  render(<RepoBar robot={robot} readOnly={false} appMode={false} robotId="r1" onSynced={onSynced} {...props} />);

beforeEach(() => {
  vi.clearAllMocks();
  client.gitStatus.mockResolvedValue({ isRepo: false, branch: null, remote: null, ahead: 0, behind: 0, dirty: false });
  client.info.mockResolvedValue({ path: "/p", syncRoot: "robot" });
});

describe("RepoBar", () => {
  it("custom robot: linking opens the Sync dialog", async () => {
    sync.checkRepo.mockResolvedValue({ state: "custom" });
    sync.linkRepo.mockResolvedValue(link);
    sync.planSync.mockResolvedValue(plan());
    bar();
    fireEvent.click(await screen.findByText("Connect GitHub repo"));
    expect(screen.getAllByRole("textbox")).toHaveLength(1); // #161: only the repo link
    fireEvent.change(screen.getByPlaceholderText("https://github.com/owner/repo"), { target: { value: "o/r" } });
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    expect(await screen.findByText(/1 files to update, 0 to remove/)).toBeInTheDocument();
    expect(sync.linkRepo).toHaveBeenCalledWith(session, "o/r");
    // #161: the link dialog has a single field.
  });

  it("linkUrl rebuilds the one-field link (#161)", () => {
    expect(linkUrl({ owner: "o", repo: "r", branch: "main", root: "" })).toBe("https://github.com/o/r");
    expect(linkUrl({ owner: "o", repo: "r", branch: "dev", root: "" })).toBe("https://github.com/o/r/tree/dev");
    expect(linkUrl({ owner: "o", repo: "r", branch: "main", root: "robot" })).toBe("https://github.com/o/r/tree/main/robot");
  });

  it("update available: Sync shows counts, applies and calls onSynced", async () => {
    sync.checkRepo.mockResolvedValue({ state: "update_available", link, head: "abcdef1234" });
    sync.planSync.mockResolvedValue(plan());
    sync.applySync.mockResolvedValue({ written: 1, deleted: 0 });
    const onSynced = vi.fn();
    bar({}, onSynced);
    expect(await screen.findByText("Update available")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sync" }));
    expect(await screen.findByText(/1 files to update/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Sync" }).at(-1)!);
    await waitFor(() => expect(onSynced).toHaveBeenCalled());
    expect(await screen.findByText("Synced: 1 updated, 0 removed.")).toBeInTheDocument();
  });

  it("overwrites show the warning and the Overwrite and sync button", async () => {
    sync.checkRepo.mockResolvedValue({ state: "up_to_date", link, head: "a" });
    sync.planSync.mockResolvedValue(plan(["/a.py"]));
    bar();
    fireEvent.click(await screen.findByRole("button", { name: "Sync" }));
    expect(await screen.findByTestId("overwrite-warning")).toHaveTextContent("will be overwritten");
    expect(screen.getByRole("button", { name: "Overwrite and sync" })).toBeInTheDocument();
  });

  it("read-only: the buttons are disabled", async () => {
    sync.checkRepo.mockResolvedValue({ state: "custom" });
    bar({ readOnly: true });
    expect(await screen.findByText("Connect GitHub repo")).toBeDisabled();
  });

  it("app mode with a Git folder: Git pull and Commit & push call the client", async () => {
    sync.checkRepo.mockResolvedValue({ state: "custom" });
    const status = { isRepo: true, branch: "main", remote: "origin", ahead: 1, behind: 2, dirty: true };
    client.gitStatus.mockResolvedValue(status);
    client.gitPull.mockResolvedValue(status);
    client.gitPush.mockResolvedValue(status);
    bar({ appMode: true });
    fireEvent.click(await screen.findByRole("button", { name: "Git pull" }));
    await waitFor(() => expect(client.gitPull).toHaveBeenCalledWith("r1"));
    fireEvent.click(screen.getByRole("button", { name: "Commit & push…" }));
    fireEvent.click(await screen.findByRole("button", { name: "Commit & push" }));
    await waitFor(() => expect(client.gitPush).toHaveBeenCalledWith("r1", "Update from XRPCode"));
  });
});
