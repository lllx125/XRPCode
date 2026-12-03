// IgnoreRules: built-in names and `.xrpignore` (gitignore-lite).
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { IgnoreRules } from "../../../app/src/workspace/ignore";
import { tempDir } from "./_helpers";

async function rules(text?: string) {
  const dir = await tempDir();
  if (text !== undefined) await writeFile(join(dir, ".xrpignore"), text);
  return IgnoreRules.load(dir);
}

describe("IgnoreRules", () => {
  it("built-in rules", async () => {
    const r = await rules();
    for (const p of [".git/config", ".vscode", "node_modules/a/b.js", "src/__pycache__/x.pyc", "venv/bin/python", "README.md", "AGENTS.md", "CLAUDE.md", "LICENSE", "x.tmp"]) {
      expect(r.ignored(p, false), p).toBe(true);
    }
    for (const p of ["main.py", "lib/README.md", "docs/AGENTS.md", "lib/util.py"]) expect(r.ignored(p, false), p).toBe(false);
  });

  it(".xrpignore semantics", async () => {
    const r = await rules("# comment\n\nbuild/\n/top.py\n*.log\ndocs/**/*.png\n!keep.log\n");
    expect(r.ignored("a/build", true)).toBe(true);
    expect(r.ignored("a/build/x.py", false)).toBe(true); // child of an ignored folder
    expect(r.ignored("build", false)).toBe(false); // a file named build
    expect(r.ignored("top.py", false)).toBe(true);
    expect(r.ignored("a/top.py", false)).toBe(false);
    expect(r.ignored("x/y/z.log", false)).toBe(true);
    expect(r.ignored("keep.log", false)).toBe(true); // negations are skipped
    expect(r.ignored("docs/a.png", false)).toBe(true);
    expect(r.ignored("docs/a/b/c.png", false)).toBe(true);
    expect(r.ignored("img/a.png", false)).toBe(false);
    expect(r.ignored("comment", false)).toBe(false);
  });
});
