import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { FileOpError, convertToPython, copyEntry, copyFile, download, duplicate, exists, freeCopyName, loadFile, moveEntry, paste, validateName, walk, withExtension } from "@/coding/file-ops";
import { MemorySource } from "./memory-source";

describe("file-ops", () => {
  it("validates names and adds extensions", () => {
    expect(validateName("")).not.toBeNull();
    expect(validateName("a/b")).not.toBeNull();
    expect(validateName("ok")).toBeNull();
    expect(withExtension("a", "python")).toBe("a.py");
    expect(withExtension("a.blocks", "blocks")).toBe("a.blocks");
    expect(withExtension("notes", "markdown")).toBe("notes.md");
    expect(withExtension("notes.MD", "markdown")).toBe("notes.MD");
  });

  it("checks existence, loads text and walks folders", async () => {
    const src = new MemorySource({ "/prog.py": "print(1)", "/lib/x.py": "x" });
    expect(await exists(src, "/prog.py")).toBe(true);
    expect(await exists(src, "/nope.py")).toBe(false);
    expect((await loadFile(src, "/prog.py")).text).toBe("print(1)");
    expect((await walk(src, "/")).sort()).toEqual(["/lib/x.py", "/prog.py"]);
  });

  it("copy refuses to overwrite unless asked", async () => {
    const src = new MemorySource({ "/a.py": "a", "/b.py": "b" });
    await expect(copyFile(src, "/a.py", "/b.py")).rejects.toBeInstanceOf(FileOpError);
    await copyFile(src, "/a.py", "/b.py", true);
    expect(src.text("/b.py")).toBe("a");
  });

  it("copyEntry copies a folder tree and refuses copying a folder into itself (#159)", async () => {
    const src = new MemorySource({ "/lib/a.py": "a", "/lib/sub/b.py": "b" });
    await copyEntry(src, "/lib", "/lib2", true);
    expect(src.text("/lib2/a.py")).toBe("a");
    expect(src.text("/lib2/sub/b.py")).toBe("b");
    await expect(copyEntry(src, "/lib", "/lib/inner", true)).rejects.toMatchObject({ code: "into_itself" });
    await expect(copyEntry(src, "/lib", "/lib2", true)).rejects.toMatchObject({ code: "exists" });
  });

  it("moveEntry moves a file and refuses an existing target, a folder into itself and system paths (#159)", async () => {
    const src = new MemorySource({ "/a.py": "a", "/lib/b.py": "b", "/lib/XRPLib/x.py": "x", "/dst/a.py": "other", "/dst/keep.py": "k" });
    expect(await moveEntry(src, "/lib/b.py", "/dst")).toBe("/dst/b.py");
    expect(src.text("/dst/b.py")).toBe("b");
    expect(src.files.has("/lib/b.py")).toBe(false);
    expect(await moveEntry(src, "/dst/keep.py", "/dst")).toBe("/dst/keep.py"); // same folder: no-op
    await expect(moveEntry(src, "/a.py", "/dst")).rejects.toMatchObject({ code: "exists" });
    await expect(moveEntry(src, "/lib", "/lib/sub")).rejects.toMatchObject({ code: "into_itself" });
    await expect(moveEntry(src, "/lib/XRPLib/x.py", "/dst")).rejects.toMatchObject({ code: "system" });
    await expect(moveEntry(src, "/a.py", "/lib/XRPLib")).rejects.toMatchObject({ code: "system" });
  });

  it("freeCopyName yields 'a copy.py', 'a copy 2.py' and 'lib copy' for a folder (#159)", async () => {
    const src = new MemorySource({ "/a.py": "a", "/lib/x.py": "x" });
    expect(await freeCopyName(src, "/", "new.py")).toBe("new.py");
    expect(await freeCopyName(src, "/", "a.py")).toBe("a copy.py");
    src.put("/a copy.py", "");
    expect(await freeCopyName(src, "/", "a.py")).toBe("a copy 2.py");
    expect(await freeCopyName(src, "/", "lib")).toBe("lib copy");
  });

  it("duplicate and paste (copy keeps the source, cut removes it, cut onto an existing name is refused) (#159)", async () => {
    const src = new MemorySource({ "/a.py": "a", "/d/a.py": "other", "/d/z.py": "z" });
    expect(await duplicate(src, "/a.py", false)).toBe("/a copy.py");
    expect(src.text("/a copy.py")).toBe("a");
    expect(await paste(src, { op: "copy", path: "/a.py", isDir: false }, "/d")).toBe("/d/a copy.py");
    expect(src.text("/a.py")).toBe("a");
    expect(await paste(src, { op: "cut", path: "/d/z.py", isDir: false }, "/")).toBe("/z.py");
    expect(src.files.has("/d/z.py")).toBe(false);
    await expect(paste(src, { op: "cut", path: "/a.py", isDir: false }, "/d")).rejects.toMatchObject({ code: "exists" });
  });

  it("convertToPython writes the .py next to the .blocks and refuses an existing one unless overwrite (#159)", async () => {
    const src = new MemorySource({ "/x.blocks": "ignored" });
    expect(await convertToPython(src, "/x.blocks", "print(1)\n")).toBe("/x.py");
    expect(src.text("/x.py")).toBe("print(1)\n");
    await expect(convertToPython(src, "/x.blocks", "print(2)\n")).rejects.toBeInstanceOf(FileOpError);
    await convertToPython(src, "/x.blocks", "print(2)\n", true);
    expect(src.text("/x.py")).toBe("print(2)\n");
  });

  it("download saves a file under its name and a folder as a zip with relative paths (#159)", async () => {
    const src = new MemorySource({ "/prog.py": "m", "/lib/a.py": "a", "/lib/XRPLib/s.py": "s" });
    const saved: { name: string; blob: Blob }[] = [];
    const save = (name: string, blob: Blob) => void saved.push({ name, blob });
    await download(src, "/prog.py", false, "robot", save);
    expect(saved[0].name).toBe("prog.py");
    await download(src, "/", true, "xrp-1", save);
    expect(saved[1].name).toBe("xrp-1.zip");
    const zip = await JSZip.loadAsync(await saved[1].blob.arrayBuffer());
    expect(Object.keys(zip.files).filter((n) => !n.endsWith("/")).sort()).toEqual(["lib/a.py", "prog.py"]); // system files skipped
  });
});
