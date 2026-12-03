import { describe, expect, it } from "vitest";
import { FileOpError, copyFile, exists, loadFile, saveAs, validateName, walk, withExtension } from "@/coding/file-ops";
import { useCodingStore } from "@/coding/store";
import { MemorySource } from "./memory-source";

describe("file-ops", () => {
  it("validates names and adds extensions", () => {
    expect(validateName("")).not.toBeNull();
    expect(validateName("a/b")).not.toBeNull();
    expect(validateName("ok")).toBeNull();
    expect(withExtension("a", "python")).toBe("a.py");
    expect(withExtension("a.blocks", "blocks")).toBe("a.blocks");
  });

  it("checks existence, loads text and walks folders", async () => {
    const src = new MemorySource({ "/main.py": "print(1)", "/lib/x.py": "x" });
    expect(await exists(src, "/main.py")).toBe(true);
    expect(await exists(src, "/nope.py")).toBe(false);
    expect((await loadFile(src, "/main.py")).text).toBe("print(1)");
    expect((await walk(src, "/")).sort()).toEqual(["/lib/x.py", "/main.py"]);
  });

  it("copy refuses to overwrite unless asked", async () => {
    const src = new MemorySource({ "/a.py": "a", "/b.py": "b" });
    await expect(copyFile(src, "/a.py", "/b.py")).rejects.toBeInstanceOf(FileOpError);
    await copyFile(src, "/a.py", "/b.py", true);
    expect(src.text("/b.py")).toBe("a");
  });

  it("Save As writes the buffer and retargets the tab", async () => {
    const src = new MemorySource({ "/a.py": "old" });
    useCodingStore.setState({ robots: {} });
    useCodingStore.getState().openFile("r", { path: "/a.py", text: "old" });
    useCodingStore.getState().setText("r", "/a.py", "new");
    await saveAs(src, "r", { path: "/a.py", text: "new" }, "/c.py");
    expect(src.text("/c.py")).toBe("new");
    expect(src.text("/a.py")).toBe("old");
    expect(useCodingStore.getState().robots.r.activePath).toBe("/c.py");
  });
});
