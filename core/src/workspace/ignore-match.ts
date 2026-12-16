/**
 * Which paths of a sync directory / repository folder are not robot files
 * (see `specs/coding-panel.md` -> "core/src/workspace/ignore-match.ts").
 *
 * Pure (no I/O) so both the local app (`IgnoreRules`) and the website's repo sync
 * can use the same built-in rules and `.xrpignore` patterns.
 * Paths are relative to the sync directory, with `/` separators (`lib/foo.py`).
 */

/** Folder or file names ignored at any depth (besides names starting with `.`). */
const IGNORED_SEGMENTS = new Set(["node_modules", "__pycache__", "venv", "env"]);

/** Files ignored only at the top of the sync directory. */
const IGNORED_TOP_FILES = new Set(["README.md", "AGENTS.md", "CLAUDE.md", "LICENSE", "LICENSE.md", "LICENSE.txt"]);

/** One compiled `.xrpignore` line. */
interface Pattern {
  /** Matches a slash-joined path (anchored at both ends). */
  regex: RegExp;
  /** True when the pattern contains a `/` (other than a trailing one): matched against the whole path. */
  anchored: boolean;
  /** Trailing `/`: matches directories only. */
  dirOnly: boolean;
}

/**
 * Converts one glob (without leading or trailing `/`) to a regular expression:
 * `**` = any number of segments, `*` = any characters but `/`, `?` = one character but `/`.
 */
function globToRegex(glob: string): RegExp {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      // `**/` matches zero or more whole segments; a bare `**` matches anything.
      if (glob[i + 2] === "/") {
        out += "(?:.*/)?";
        i += 2;
      } else {
        out += ".*";
        i += 1;
      }
    } else if (c === "*") out += "[^/]*";
    else if (c === "?") out += "[^/]";
    else out += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`);
}

/** Parses the text of an `.xrpignore` file (gitignore-lite; `!` negations are skipped). */
function parseIgnore(text: string): Pattern[] {
  const out: Pattern[] = [];
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim();
    if (line === "" || line.startsWith("#") || line.startsWith("!")) continue;
    const dirOnly = line.endsWith("/");
    line = line.replace(/\/+$/, "");
    const anchored = line.includes("/");
    line = line.replace(/^\/+/, "");
    if (line === "") continue;
    out.push({ regex: globToRegex(line), anchored, dirOnly });
  }
  return out;
}

/**
 * Builds the matcher for the built-in rules plus the text of an `.xrpignore`
 * (`null` = none). The matcher returns true when `relPath` is not a robot file;
 * a path is also ignored when one of its parent folders is.
 */
export function createIgnoreMatcher(xrpignore: string | null): (relPath: string, isDir: boolean) => boolean {
  const patterns = xrpignore === null ? [] : parseIgnore(xrpignore);

  const matches = (path: string, name: string, isDir: boolean): boolean => {
    for (const p of patterns) {
      if (p.dirOnly && !isDir) continue;
      if (p.regex.test(p.anchored ? path : name)) return true;
    }
    return false;
  };

  return (relPath, isDir) => {
    const segments = relPath.split("/").filter((s) => s !== "");
    if (segments.length === 0) return false; // the sync directory itself
    if (segments.length === 1 && !isDir && IGNORED_TOP_FILES.has(segments[0])) return true;
    if (relPath.endsWith(".tmp") && !isDir) return true; // atomic write in progress
    // Check every prefix: parents are directories, the last one has the caller's type.
    for (let i = 0; i < segments.length; i++) {
      const name = segments[i];
      if (name.startsWith(".") || IGNORED_SEGMENTS.has(name)) return true;
      const prefix = segments.slice(0, i + 1).join("/");
      const prefixIsDir = i < segments.length - 1 || isDir;
      if (matches(prefix, name, prefixIsDir)) return true;
    }
    return false;
  };
}
