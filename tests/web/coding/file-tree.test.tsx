// The real FileTree on an in-memory source (#159): right-click menu, clipboard, drag and
// drop, keyboard and the start-file badge. (CodingPanel's own tests mock the tree.)
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { serializeBlocks } from "@/coding/blocks-format";
import { FileTree } from "@/coding/FileTree";
import { useCodingStore } from "@/coding/store";
import { MemorySource } from "./memory-source";

const K = "r1";

function mount(source: MemorySource, extra: Partial<React.ComponentProps<typeof FileTree>> = {}) {
  const onOpen = vi.fn();
  const onRenamed = vi.fn();
  const onDeleted = vi.fn();
  render(<FileTree source={source} robotKey={K} slug="xrp-1" session={null} onOpen={onOpen} onRenamed={onRenamed} onDeleted={onDeleted} {...extra} />);
  return { onOpen, onRenamed, onDeleted };
}

/** The `treeitem` row showing `name`. */
const row = (name: string) => screen.getByRole("treeitem", { name: new RegExp(`^${name}`) });
const choose = (name: string) => fireEvent.click(screen.getByRole("menuitem", { name: new RegExp(`^${name}`) }));

describe("FileTree (#159)", () => {
  beforeEach(() => useCodingStore.setState({ robots: {} }));

  it("right-clicking the empty area shows the root menu", async () => {
    mount(new MemorySource({ "/main.py": "1" }));
    await screen.findByText("main.py");
    fireEvent.contextMenu(screen.getByRole("tree"));
    for (const name of ["New File", "New Folder", "Paste", "Download all files", "Drivers", "Back up to ZIP", "Restore from ZIP"]) {
      expect(screen.getByRole("menuitem", { name: new RegExp(`^${name}`) })).toBeInTheDocument();
    }
    expect(screen.getByRole("menuitem", { name: /^Paste/ })).toBeDisabled(); // empty clipboard
  });

  it("keeps its files after leaving the page while a program runs, and re-lists when it ends (#198)", async () => {
    const src = new MemorySource({ "/main.py": "1", "/lib/a.py": "2" });
    const props = { source: src, robotKey: K, slug: "x", session: null, onOpen: vi.fn(), onRenamed: vi.fn(), onDeleted: vi.fn() };
    const first = render(<FileTree {...props} />);
    fireEvent.click(await screen.findByText("lib"));
    await screen.findByText("a.py");
    first.unmount();

    const list = vi.spyOn(src, "list");
    const second = render(<FileTree {...props} running />);
    expect(screen.getByText("main.py")).toBeInTheDocument();
    expect(screen.getByText("a.py")).toBeInTheDocument(); // still expanded
    expect(screen.getByRole("button", { name: "Refresh" })).toBeDisabled();
    expect(list).not.toHaveBeenCalled();

    src.put("/log.txt", "written by the program");
    second.rerender(<FileTree {...props} running={false} />);
    await screen.findByText("log.txt");

    // A failing listing keeps the last one.
    list.mockRejectedValue(new Error("busy"));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await act(async () => undefined);
    expect(screen.getByText("main.py")).toBeInTheDocument();
  });

  it("says why it is empty when first opened during a run (#198)", () => {
    mount(new MemorySource({ "/main.py": "1" }), { running: true });
    expect(screen.getByText("Files are shown when the program stops.")).toBeInTheDocument();
  });

  it("New File from the root menu creates and opens the file", async () => {
    const src = new MemorySource({ "/main.py": "1" });
    const { onOpen } = mount(src);
    await screen.findByText("main.py");
    fireEvent.contextMenu(screen.getByRole("tree"));
    choose("New File");
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "robot" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith("/robot.py"));
    expect(src.files.has("/robot.py")).toBe(true);
  });

  it("New File with Markdown creates an empty .md file and opens it (#163)", async () => {
    const src = new MemorySource({ "/main.py": "1" });
    const { onOpen } = mount(src);
    await screen.findByText("main.py");
    fireEvent.contextMenu(screen.getByRole("tree"));
    choose("New File");
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "notes" } });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "markdown" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith("/notes.md"));
    expect(src.text("/notes.md")).toBe("");
  });

  it("Convert to Python on a .blocks file writes the .py and opens it", async () => {
    const src = new MemorySource({ "/x.blocks": serializeBlocks("print(7)\n", "{}") });
    const { onOpen } = mount(src);
    await screen.findByText("x.blocks");
    fireEvent.contextMenu(row("x.blocks"));
    choose("Convert to Python");
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith("/x.py"));
    expect(src.text("/x.py")).toBe("print(7)\n");
  });

  it("Copy then Paste on a file creates 'copy'; Cut then Paste moves it and renames open tabs", async () => {
    const src = new MemorySource({ "/a.py": "a", "/d/keep.py": "k" });
    const { onRenamed } = mount(src);
    await screen.findByText("a.py");
    fireEvent.contextMenu(row("a.py"));
    choose("Copy");
    fireEvent.contextMenu(row("a.py"));
    choose("Paste");
    await waitFor(() => expect(src.text("/a copy.py")).toBe("a"));

    fireEvent.contextMenu(row("a.py"));
    choose("Cut");
    fireEvent.contextMenu(row("d"));
    choose("Paste");
    await waitFor(() => expect(src.files.has("/d/a.py")).toBe(true));
    expect(src.files.has("/a.py")).toBe(false);
    expect(onRenamed).toHaveBeenCalledWith("/a.py", "/d/a.py");
    expect(useCodingStore.getState().robots[K].clipboard).toBeNull();
  });

  it("dragging a file row onto a folder row moves it", async () => {
    const src = new MemorySource({ "/a.py": "a", "/d/keep.py": "k" });
    const { onRenamed } = mount(src);
    await screen.findByText("a.py");
    const data = new Map<string, string>();
    const dataTransfer = { setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k) ?? "", files: [], effectAllowed: "" };
    fireEvent.dragStart(row("a.py"), { dataTransfer });
    fireEvent.dragOver(row("d"), { dataTransfer });
    fireEvent.drop(row("d"), { dataTransfer });
    await waitFor(() => expect(src.files.has("/d/a.py")).toBe(true));
    expect(onRenamed).toHaveBeenCalledWith("/a.py", "/d/a.py");
  });

  it("F2 on a focused row opens the Rename dialog", async () => {
    mount(new MemorySource({ "/a.py": "a" }));
    await screen.findByText("a.py");
    fireEvent.keyDown(row("a.py"), { key: "F2" });
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByDisplayValue("a.py")).toBeInTheDocument();
  });

  it("Ctrl+C then Ctrl+V on a row copies it", async () => {
    const src = new MemorySource({ "/a.py": "a" });
    mount(src);
    await screen.findByText("a.py");
    fireEvent.keyDown(row("a.py"), { key: "c", ctrlKey: true });
    await act(async () => fireEvent.keyDown(row("a.py"), { key: "v", ctrlKey: true }));
    await waitFor(() => expect(src.text("/a copy.py")).toBe("a"));
  });

  it("disables Rename and Delete on system entries but not Copy", async () => {
    mount(new MemorySource({ "/boot.py": "b" }));
    await screen.findByText("boot.py");
    fireEvent.contextMenu(row("boot.py"));
    expect(screen.getByRole("menuitem", { name: /^Rename/ })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: /^Delete/ })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: /^Copy/ })).toBeEnabled();
  });

  it("badges /start.py as the boot file, and /start.blocks only without /start.py", async () => {
    const view = mount(new MemorySource({ "/start.py": "1", "/start.blocks": "2" }));
    await screen.findByText("start.py");
    expect(row("start.py").querySelector("[data-testid=start-badge]")).not.toBeNull();
    expect(row("start.blocks").querySelector("[data-testid=start-badge]")).toBeNull();
    void view;
  });

  it("the lock and the start badge sit in the same fixed-width slot (#161)", async () => {
    mount(new MemorySource({ "/start.py": "1", "/boot.py": "b" }));
    await screen.findByText("boot.py");
    const lockSlot = row("boot.py").querySelector("[data-testid=lock-icon]")!.parentElement!;
    const startSlot = row("start.py").querySelector("[data-testid=start-badge]")!.parentElement!;
    expect(lockSlot.className).toBe(startSlot.className);
    expect(lockSlot.className).toContain("w-4");
  });

  it("read only: changing items are disabled, Copy and Download stay enabled", async () => {
    // Read only skips listing, so list once as controller, then re-render read only.
    const src = new MemorySource({ "/a.py": "a" });
    const props = { source: src, robotKey: K, slug: "x", session: null, onOpen: vi.fn(), onRenamed: vi.fn(), onDeleted: vi.fn() };
    const view = render(<FileTree {...props} />);
    await screen.findByText("a.py");
    view.rerender(<FileTree {...props} readOnly />);
    fireEvent.contextMenu(row("a.py"));
    expect(screen.getByRole("menuitem", { name: /^Rename/ })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: /^Delete/ })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: /^Copy/ })).toBeEnabled();
    expect(screen.getByRole("menuitem", { name: /^Download/ })).toBeEnabled();
  });
});
