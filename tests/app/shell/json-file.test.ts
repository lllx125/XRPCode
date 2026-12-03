import { describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readJsonFile, writeFileAtomic, writeJsonFile } from "../../../app/src/json-file";
import { tempDir } from "./_helpers";

describe("json-file", () => {
  it("returns the fallback for a missing file", async () => {
    const dir = await tempDir();
    expect(await readJsonFile(join(dir, "a.json"), { x: 1 })).toEqual({ x: 1 });
  });

  it("moves a corrupt file to .bad and returns the fallback", async () => {
    const dir = await tempDir();
    const p = join(dir, "a.json");
    await writeFile(p, "{not json");
    expect(await readJsonFile(p, [])).toEqual([]);
    expect(existsSync(p)).toBe(false);
    expect(await readFile(p + ".bad", "utf8")).toBe("{not json");
  });

  it("round-trips JSON and creates parent folders", async () => {
    const dir = await tempDir();
    const p = join(dir, "deep", "er", "a.json");
    await writeJsonFile(p, { a: [1, 2] });
    expect(await readJsonFile(p, null)).toEqual({ a: [1, 2] });
  });

  it("never leaves a partial target when the rename fails", async () => {
    const dir = await tempDir();
    const p = join(dir, "a.json");
    await writeFileAtomic(p, "old");
    // Make the final rename fail, as if the process died before it.
    const fs = await import("node:fs/promises");
    vi.resetModules();
    vi.doMock("node:fs/promises", () => ({ ...fs, rename: () => Promise.reject(new Error("boom")) }));
    const mod = await import("../../../app/src/json-file");
    await expect(mod.writeFileAtomic(p, "new content")).rejects.toThrow("boom");
    vi.doUnmock("node:fs/promises");
    expect(await readFile(p, "utf8")).toBe("old");
    expect(await readdir(dir)).toEqual(["a.json"]); // temp file cleaned up
  });
});
