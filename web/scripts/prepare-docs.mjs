// Copies the repo's `docs/` folder to `web/.docs-build/`, adding the frontmatter fumadocs
// needs (specs/doc.md -> web/scripts/prepare-docs.mjs). Run by `scripts/prepare.mjs` before
// dev, build and test; `--watch` re-runs it whenever something under `docs/` changes.
//
// Environment (used by tests): XRPCODE_DOCS_DIR overrides the source folder.
import matter from "gray-matter";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "..");

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp"]);

/** Short words kept lowercase inside a title (book-title style), unless first or last. */
const MINOR_WORDS = new Set(["a", "an", "the", "and", "but", "or", "nor", "for", "of", "on", "in", "at", "to", "by", "as", "via", "vs"]);

/**
 * Title-cases a page or folder title like a book title: "using a game pad" -> "Using a Game Pad",
 * "wi-fi and firmware" -> "Wi-Fi and Firmware". Words that already contain an uppercase letter
 * (XRP, XRPLib, iPad) or start with a non-letter (/law.py, `code`) are left alone.
 */
export function titleCase(text) {
  const words = text.split(" ");
  // Indexes of the first and last real words (ignoring empty strings from double spaces).
  const real = words.map((w, i) => (w ? i : -1)).filter((i) => i >= 0);
  const first = real[0];
  const last = real[real.length - 1];
  return words
    .map((word, i) => {
      if (!/^[a-z]/.test(word) || /[A-Z]/.test(word)) return word;
      if (i !== first && i !== last && MINOR_WORDS.has(word)) return word;
      // Capitalize each hyphen-separated part: "wi-fi" -> "Wi-Fi".
      return word
        .split("-")
        .map((part) => (/^[a-z]/.test(part) ? part[0].toUpperCase() + part.slice(1) : part))
        .join("-");
    })
    .join(" ");
}

/** "wifi-setup" -> "Wifi Setup": the fallback page title taken from a file or folder name. */
export function titleFromName(name) {
  const text = name.replace(/[-_]+/g, " ").trim();
  return text ? titleCase(text) : name;
}

/**
 * Title-cases a fumadocs `meta.json`: its `title` and every separator entry ("---Text---")
 * of `pages`. Returns the new JSON text, or `null` when the input is not valid JSON.
 */
export function titleCaseMeta(raw) {
  let meta;
  try {
    meta = JSON.parse(raw);
  } catch {
    return null; // reported by scripts/check_docs.py
  }
  if (typeof meta.title === "string") meta.title = titleCase(meta.title);
  if (Array.isArray(meta.pages)) {
    meta.pages = meta.pages.map((p) => {
      const sep = typeof p === "string" ? /^---(.+)---$/.exec(p) : null;
      return sep ? `---${titleCase(sep[1])}---` : p;
    });
  }
  return JSON.stringify(meta, null, 2) + "\n";
}

/** Lists every file under `dir` as POSIX-style relative paths (sorted, deterministic). */
function walk(dir, base = "") {
  const out = [];
  for (const entry of fs.readdirSync(path.join(dir, base), { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...walk(dir, rel));
    else out.push(rel);
  }
  return out.sort();
}

/** URL slug of a page: "a/b.md" -> "a/b", "a/index.md" -> "a", "index.md" -> "". */
export function slugOf(rel) {
  const noExt = rel.replace(/\.md$/, "");
  if (noExt === "index") return "";
  return noExt.endsWith("/index") ? noExt.slice(0, -"/index".length) : noExt;
}

/**
 * Completes the frontmatter of one markdown file.
 * Returns the text to write and the page title (used by the generated index).
 */
export function completeMarkdown(raw, rel) {
  const parsed = matter(raw);
  if (typeof parsed.data.title === "string" && parsed.data.title.trim()) {
    const title = titleCase(parsed.data.title);
    // Already complete: keep the file byte for byte.
    if (title === parsed.data.title) return { text: raw, title };
    return { text: matter.stringify(parsed.content, { ...parsed.data, title }), title };
  }
  const baseName = path.posix.basename(rel, ".md");
  const nameForTitle = baseName === "index" ? path.posix.basename(path.posix.dirname(rel)) : baseName;
  const lines = parsed.content.split("\n");
  const first = lines.findIndex((l) => l.trim() !== "");
  const h1 = first >= 0 ? /^#\s+(.+?)\s*#*\s*$/.exec(lines[first]) : null;
  let title;
  let body = parsed.content;
  if (h1) {
    // fumadocs renders the title itself, so drop the heading line from the body.
    title = titleCase(h1[1]);
    body = [...lines.slice(0, first), ...lines.slice(first + 1)].join("\n");
  } else {
    title = titleFromName(nameForTitle === "." || nameForTitle === "" ? "docs" : nameForTitle);
  }
  return { text: matter.stringify(body, { ...parsed.data, title }), title };
}

/**
 * Builds `.docs-build/` (and `public/docs-assets/`) from `docsDir`.
 * @param {{docsDir?: string, buildDir?: string, assetsDir?: string}} options
 */
export function prepareDocs(options = {}) {
  const docsDir = options.docsDir ?? process.env.XRPCODE_DOCS_DIR ?? path.resolve(webDir, "..", "docs");
  const buildDir = options.buildDir ?? path.join(webDir, ".docs-build");
  const assetsDir = options.assetsDir ?? path.join(webDir, "public", "docs-assets");

  fs.rmSync(buildDir, { recursive: true, force: true });
  fs.rmSync(assetsDir, { recursive: true, force: true });
  fs.mkdirSync(buildDir, { recursive: true });

  const files = fs.existsSync(docsDir) ? walk(docsDir) : [];
  const sources = {}; // build path -> original docs/ path
  const slugs = [];
  const titles = {}; // page rel path -> title
  const folderTitles = {}; // folder -> meta.json title

  for (const rel of files) {
    const from = path.join(docsDir, rel);
    const to = path.join(buildDir, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    const ext = path.extname(rel).toLowerCase();
    if (ext === ".md") {
      const { text, title } = completeMarkdown(fs.readFileSync(from, "utf8"), rel);
      fs.writeFileSync(to, text);
      titles[rel] = title;
      sources[rel] = rel;
      slugs.push(slugOf(rel));
    } else if (IMAGE_EXTENSIONS.has(ext)) {
      fs.copyFileSync(from, to);
      const publicTo = path.join(assetsDir, rel);
      fs.mkdirSync(path.dirname(publicTo), { recursive: true });
      fs.copyFileSync(from, publicTo);
    } else if (path.posix.basename(rel) === "meta.json") {
      const cased = titleCaseMeta(fs.readFileSync(from, "utf8"));
      if (cased === null) {
        // Invalid JSON is reported by scripts/check_docs.py; the build copies it and ignores the title.
        fs.copyFileSync(from, to);
      } else {
        fs.writeFileSync(to, cased);
        const meta = JSON.parse(cased);
        if (typeof meta.title === "string") folderTitles[path.posix.dirname(rel)] = meta.title;
      }
    } else {
      fs.copyFileSync(from, to);
    }
  }

  if (!slugs.includes("")) {
    // No docs/index.md: generate a landing page listing the top-level entries.
    fs.writeFileSync(path.join(buildDir, "index.md"), generatedIndex(titles, folderTitles));
    slugs.push("");
  }

  fs.writeFileSync(path.join(buildDir, ".sources.json"), JSON.stringify(sources, null, 2) + "\n");
  fs.writeFileSync(path.join(buildDir, "pages.json"), JSON.stringify(slugs.sort(), null, 2) + "\n");
}

/** Markdown of the generated `/docs` landing page. */
function generatedIndex(titles, folderTitles) {
  const items = [];
  const folders = new Set();
  for (const rel of Object.keys(titles)) {
    const parts = rel.split("/");
    if (parts.length === 1) {
      items.push({ title: titles[rel], link: rel });
    } else if (!folders.has(parts[0])) {
      folders.add(parts[0]);
      const index = `${parts[0]}/index.md`;
      const title = folderTitles[parts[0]] ?? titles[index] ?? titleFromName(parts[0]);
      items.push({ title, link: titles[index] !== undefined ? index : undefined });
    }
  }
  items.sort((a, b) => a.title.localeCompare(b.title));
  const list = items.length
    ? items.map((i) => (i.link ? `- [${i.title}](${i.link})` : `- ${i.title}`)).join("\n")
    : "No documentation yet.";
  return `---\ntitle: Getting Started\n---\n\n${list}\n`;
}

// CLI entry: `node prepare-docs.mjs [--watch]` (other flags such as --offline are ignored).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  prepareDocs();
  if (process.argv.includes("--watch")) {
    const docsDir = process.env.XRPCODE_DOCS_DIR ?? path.resolve(webDir, "..", "docs");
    let timer;
    // Debounce: editors fire several events per save.
    fs.watch(docsDir, { recursive: true }, () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        try {
          prepareDocs();
          console.log("prepare-docs: rebuilt .docs-build");
        } catch (err) {
          console.error("prepare-docs:", err);
        }
      }, 100);
    });
  }
}
