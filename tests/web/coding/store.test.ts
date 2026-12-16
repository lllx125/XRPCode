import { beforeEach, describe, expect, it } from "vitest";
import { kindForPath, languageForPath, useCodingStore } from "@/coding/store";

const K = "r1";
const s = () => useCodingStore.getState();

describe("coding store", () => {
  beforeEach(() => useCodingStore.setState({ robots: {} }));

  it("maps paths to kinds and languages", () => {
    expect(kindForPath("/a.py")).toBe("python");
    expect(kindForPath("/a.blocks")).toBe("blocks");
    expect(languageForPath("/a.json")).toBe("json");
  });

  it("opens, edits (dirty flag), saves and closes a tab", () => {
    s().openFile(K, { path: "/a.py", text: "x" });
    s().setText(K, "/a.py", "xy");
    expect(s().robots[K].tabs[0].dirty).toBe(true);
    s().markSaved(K, "/a.py", "xy");
    expect(s().robots[K].tabs[0].dirty).toBe(false);
    s().closeTab(K, "/a.py");
    expect(s().robots[K].tabs).toHaveLength(0);
  });

  it("does not duplicate tabs and renames them", () => {
    s().openFile(K, { path: "/a.py", text: "x" });
    s().openFile(K, { path: "/a.py", text: "x" });
    expect(s().robots[K].tabs).toHaveLength(1);
    s().renameTab(K, "/a.py", "/b.py");
    expect(s().robots[K].activePath).toBe("/b.py");
  });

  it("keeps console output per robot and decodes split UTF-8", () => {
    const bytes = new TextEncoder().encode("é\n");
    s().appendConsole(K, bytes.slice(0, 1));
    s().appendConsole(K, bytes.slice(1));
    expect(s().robots[K].console[0]).toBe("é");
    s().clearConsole(K);
    expect(s().robots[K].console.join("")).toBe("");
  });

  it("clamps the font size", () => {
    s().setFontSize(1000);
    expect(s().fontSize).toBeLessThanOrEqual(40);
  });

  it("renaming a folder renames the tabs below it (#159)", () => {
    s().openFile(K, { path: "/lib/a.py", text: "a" });
    s().openFile(K, { path: "/library/b.py", text: "b" });
    s().renameTab(K, "/lib", "/pkg");
    expect(s().robots[K].tabs.map((t) => t.path)).toEqual(["/pkg/a.py", "/library/b.py"]); // /library is not below /lib
  });

  it("holds a per-robot clipboard (#159)", () => {
    s().setClipboard(K, { op: "cut", path: "/a.py", isDir: false });
    expect(s().robots[K].clipboard).toEqual({ op: "cut", path: "/a.py", isDir: false });
    expect(s().robots.other?.clipboard ?? null).toBeNull();
    s().setClipboard(K, null);
    expect(s().robots[K].clipboard).toBeNull();
  });

  it("persists the font size and the markdown preview flag (#159)", () => {
    s().setFontSize(18);
    expect(localStorage.getItem("xrpcode.fontSize")).toBe("18");
    s().setMarkdownPreview(false);
    expect(s().markdownPreview).toBe(false);
    expect(localStorage.getItem("xrpcode.coding.mdPreview")).toBe("false");
    s().setMarkdownPreview(true);
    expect(s().markdownPreview).toBe(true);
  });
});
