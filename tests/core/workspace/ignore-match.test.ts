// createIgnoreMatcher: built-in rules and `.xrpignore` semantics, without any I/O.
import { describe, expect, it } from "vitest";
import { createIgnoreMatcher } from "@xrpcode/core";

describe("createIgnoreMatcher", () => {
  it("built-in rules", () => {
    const m = createIgnoreMatcher(null);
    for (const p of [".git/config", ".vscode", "node_modules/a/b.js", "src/__pycache__/x.pyc", "venv/bin/python", "README.md", "AGENTS.md", "CLAUDE.md", "LICENSE", "x.tmp"]) {
      expect(m(p, false), p).toBe(true);
    }
    for (const p of ["main.py", "lib/README.md", "docs/AGENTS.md", "lib/util.py"]) expect(m(p, false), p).toBe(false);
  });

  it(".xrpignore semantics", () => {
    const m = createIgnoreMatcher("# comment\n\nbuild/\n/top.py\n*.log\ndocs/**/*.png\n!keep.log\n");
    expect(m("a/build", true)).toBe(true);
    expect(m("a/build/x.py", false)).toBe(true); // child of an ignored folder
    expect(m("build", false)).toBe(false); // a file named build
    expect(m("top.py", false)).toBe(true);
    expect(m("a/top.py", false)).toBe(false);
    expect(m("x/y/z.log", false)).toBe(true);
    expect(m("keep.log", false)).toBe(true); // negations are skipped
    expect(m("docs/a.png", false)).toBe(true);
    expect(m("docs/a/b/c.png", false)).toBe(true);
    expect(m("img/a.png", false)).toBe(false);
    expect(m("comment", false)).toBe(false);
  });
});
