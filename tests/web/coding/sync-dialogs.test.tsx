// LinkFolderDialog and SyncDialog with a mocked workspaceClient.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const client = vi.hoisted(() => ({
  pickFolder: vi.fn(),
  link: vi.fn(),
  status: vi.fn(),
  upload: vi.fn(),
  pull: vi.fn(),
  deleteOnRobot: vi.fn(),
  read: vi.fn(),
}));
vi.mock("@/coding/workspace-client", () => ({ workspaceClient: client }));
vi.mock("@/coding/dialogs/SyncDiff", () => ({ SyncDiff: ({ path }: { path: string }) => <div data-testid="sync-diff">{path}</div> }));

import { LinkFolderDialog } from "@/coding/dialogs/LinkFolderDialog";
import { SyncDialog } from "@/coding/dialogs/SyncDialog";

const info = { path: "/repo", syncRoot: "robot", isDefault: false, robotConnected: true, sharedWith: [] };
const session = {} as never;
const st = (path: string, state: string) => ({ path, state, localSize: 1, robotSize: 1 });

beforeEach(() => {
  vi.clearAllMocks();
  client.upload.mockResolvedValue({ done: [], conflicts: [], errors: {} });
  client.pull.mockResolvedValue({ done: [], conflicts: [], errors: {} });
  client.deleteOnRobot.mockResolvedValue({ done: [], conflicts: [], errors: {} });
});

describe("LinkFolderDialog", () => {
  it("fills the path from Choose… and links with the typed options", async () => {
    client.pickFolder.mockResolvedValue("/home/me/proj");
    client.link.mockResolvedValue(info);
    const onLinked = vi.fn();
    render(<LinkFolderDialog robotId="r1" slug="xrp" info={null} onLinked={onLinked} onClose={() => undefined} />);
    fireEvent.click(screen.getByText("Choose…"));
    await waitFor(() => expect(screen.getByDisplayValue("/home/me/proj")).toBeInTheDocument());
    fireEvent.change(screen.getByDisplayValue("."), { target: { value: "robot" } });
    fireEvent.click(screen.getByLabelText("Create the folder if it does not exist"));
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    await waitFor(() => expect(onLinked).toHaveBeenCalledWith(info));
    expect(client.link).toHaveBeenCalledWith("r1", { path: "/home/me/proj", syncRoot: "robot", create: true });
  });

  it("shows a not_found error", async () => {
    client.link.mockRejectedValue(Object.assign(new Error("nf"), { code: "not_found" }));
    render(<LinkFolderDialog robotId="r1" slug="xrp" info={null} onLinked={vi.fn()} onClose={() => undefined} />);
    fireEvent.change(screen.getByPlaceholderText(/my-robot-project/), { target: { value: "/nope" } });
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("does not exist");
  });
});

describe("SyncDialog", () => {
  const all = [st("/a.py", "local_changed"), st("/b.py", "robot_changed"), st("/c.py", "conflict"), st("/d.py", "local_only"), st("/e.py", "robot_only"), st("/ok.py", "synced")];

  it("lists non-synced files grouped by state", async () => {
    client.status.mockResolvedValue(all);
    render(<SyncDialog robotId="r1" session={session} onClose={vi.fn()} onChanged={vi.fn()} />);
    for (const name of ["Conflicts", "Changed in the folder", "Changed on the robot", "Only in the folder", "Only on the robot"]) {
      expect(await screen.findByRole("region", { name })).toBeInTheDocument();
    }
    expect(screen.queryByText("/ok.py")).toBeNull();
    expect(client.status).toHaveBeenCalledWith("r1", true);
  });

  it("first: Upload folder → robot forces an upload of everything", async () => {
    client.status.mockResolvedValue(all);
    const onChanged = vi.fn();
    render(<SyncDialog robotId="r1" session={session} first onClose={vi.fn()} onChanged={onChanged} />);
    fireEvent.click(await screen.findByText("Upload folder → robot"));
    await waitFor(() => expect(client.upload).toHaveBeenCalledWith("r1", undefined, true));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("Delete on robot needs a checked robot_only file and a confirmation", async () => {
    client.status.mockResolvedValue(all);
    render(<SyncDialog robotId="r1" session={session} onClose={vi.fn()} onChanged={vi.fn()} />);
    const del = await screen.findByRole("button", { name: "Delete on robot" });
    expect(del).toBeEnabled();
    fireEvent.click(del);
    expect(client.deleteOnRobot).not.toHaveBeenCalled();
    expect(screen.getByText("Delete 1 files on the robot? This cannot be undone.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(client.deleteOnRobot).toHaveBeenCalledWith("r1", ["/e.py"]));
  });

  it("Delete on robot is disabled once the robot_only file is unchecked", async () => {
    client.status.mockResolvedValue(all);
    render(<SyncDialog robotId="r1" session={session} onClose={vi.fn()} onChanged={vi.fn()} />);
    fireEvent.click(await screen.findByLabelText("/e.py"));
    expect(screen.getByRole("button", { name: "Delete on robot" })).toBeDisabled();
  });

  it("shows the diff when a file name is clicked", async () => {
    client.status.mockResolvedValue(all);
    render(<SyncDialog robotId="r1" session={session} onClose={vi.fn()} onChanged={vi.fn()} />);
    fireEvent.click(await screen.findByText("/a.py"));
    expect(await screen.findByTestId("sync-diff")).toHaveTextContent("/a.py");
  });
});

describe("LinkFolderDialog clone (#157)", () => {
  it("Clone fills Folder with the cloned path", async () => {
    client.gitClone = vi.fn().mockResolvedValue("/home/me/repo");
    render(<LinkFolderDialog robotId="r1" slug="xrp" info={null} onLinked={vi.fn()} onClose={() => undefined} />);
    fireEvent.change(screen.getByPlaceholderText("https://github.com/owner/repo"), { target: { value: "https://github.com/o/repo" } });
    fireEvent.change(screen.getByLabelText("Parent folder"), { target: { value: "/home/me" } });
    fireEvent.click(screen.getByRole("button", { name: "Clone" }));
    await waitFor(() => expect(screen.getByDisplayValue("/home/me/repo")).toBeInTheDocument());
    expect(client.gitClone).toHaveBeenCalledWith("https://github.com/o/repo", "/home/me");
  });
});
