// @vitest-environment node
// prepare-docs.mjs on a fixture docs/ tree (specs/doc.md -> Tests).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script without types
import { prepareDocs, titleCase } from "../../../web/scripts/prepare-docs.mjs";

let root: string;
let build: string;
let assets: string;

function write(rel: string, text: string | Buffer) {
  const file = path.join(root, "docs", rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
const read = (rel: string) => fs.readFileSync(path.join(build, rel), "utf8");

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "docs-"));
  build = path.join(root, "build");
  assets = path.join(root, "assets");
  write("with-h1.md", "# The Title\n\nBody text.\n");
  write("with-fm.md", "---\ntitle: FM Title\ndescription: Short\n---\n\n# Not a title\n\nBody\n");
  write("wifi-setup.md", "Just text, no heading.\n");
  write("lower-fm.md", "---\ntitle: setting up the robot\n---\n\nBody\n");
  write("guide/meta.json", '{ "title": "the guide",  "pages": ["---using a game pad---", "a"] }');
  write("guide/a.md", "# A\n\n![pic](img/pic.png)\n");
  write("guide/img/pic.png", Buffer.from([1, 2, 3]));
  prepareDocs({ docsDir: path.join(root, "docs"), buildDir: build, assetsDir: assets });
});

describe("prepare-docs", () => {
  it("turns the first # heading into a title and removes that line", () => {
    const text = read("with-h1.md");
    expect(text).toContain("title: The Title");
    expect(text).not.toContain("# The Title");
    expect(text).toContain("Body text.");
  });

  it("keeps a page whose frontmatter title is already title-cased byte for byte", () => {
    expect(read("with-fm.md")).toBe(fs.readFileSync(path.join(root, "docs/with-fm.md"), "utf8"));
  });

  it("title-cases a lowercase frontmatter title", () => {
    expect(read("lower-fm.md")).toContain("title: Setting Up the Robot");
  });

  it("title-cases like a book title", () => {
    expect(titleCase("using a game pad")).toBe("Using a Game Pad");
    expect(titleCase("wi-fi and firmware")).toBe("Wi-Fi and Firmware");
    expect(titleCase("XRPLib API")).toBe("XRPLib API");
    expect(titleCase("what is /law.py")).toBe("What Is /law.py");
    expect(titleCase("where to go")).toBe("Where to Go");
  });

  it("titles a page without heading from its file name", () => {
    expect(read("wifi-setup.md")).toContain("title: Wifi Setup");
  });

  it("title-cases meta.json titles and separators, keeping the rest", () => {
    expect(JSON.parse(read("guide/meta.json"))).toEqual({ title: "The Guide", pages: ["---Using a Game Pad---", "a"] });
  });

  it("copies images to the build folder and to public assets", () => {
    expect([...fs.readFileSync(path.join(build, "guide/img/pic.png"))]).toEqual([1, 2, 3]);
    expect([...fs.readFileSync(path.join(assets, "guide/img/pic.png"))]).toEqual([1, 2, 3]);
  });

  it("generates an index listing the top-level entries when index.md is missing", () => {
    const index = read("index.md");
    expect(index).toContain("title: Getting Started");
    expect(index).toContain("- [The Title](with-h1.md)");
    expect(index).toContain("- [FM Title](with-fm.md)");
    expect(index).toContain("- The Guide"); // folder titled by meta.json, no index.md to link
  });

  it("writes .sources.json and pages.json", () => {
    expect(JSON.parse(read(".sources.json"))).toEqual({
      "with-h1.md": "with-h1.md",
      "with-fm.md": "with-fm.md",
      "wifi-setup.md": "wifi-setup.md",
      "lower-fm.md": "lower-fm.md",
      "guide/a.md": "guide/a.md",
    });
    expect(JSON.parse(read("pages.json"))).toEqual(["", "guide/a", "lower-fm", "wifi-setup", "with-fm", "with-h1"]);
  });

  it("keeps docs/index.md as the landing page and handles an empty docs folder", () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), "docs-empty-"));
    prepareDocs({ docsDir: path.join(other, "none"), buildDir: path.join(other, "b"), assetsDir: path.join(other, "a") });
    expect(fs.readFileSync(path.join(other, "b/index.md"), "utf8")).toContain("No documentation yet.");
    expect(JSON.parse(fs.readFileSync(path.join(other, "b/pages.json"), "utf8"))).toEqual([""]);

    write("index.md", "# Home\n");
    prepareDocs({ docsDir: path.join(root, "docs"), buildDir: path.join(other, "b2"), assetsDir: path.join(other, "a2") });
    expect(fs.readFileSync(path.join(other, "b2/index.md"), "utf8")).toContain("title: Home");
  });
});
