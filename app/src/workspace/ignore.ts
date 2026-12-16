/**
 * Which paths of a sync directory are not robot files (see `specs/coding-panel.md` ->
 * "app/src/workspace/ignore.ts").
 *
 * A linked project folder is usually a Git repository that also holds things the robot
 * must never receive (`.git/`, `README.md`, agent instructions, tests...). Ignored paths
 * are not listed, hashed, uploaded or pulled.
 *
 * Paths are relative to the sync directory, with `/` separators (`lib/foo.py`).
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createIgnoreMatcher } from "@xrpcode/core";

/** Name of the per-project ignore file, at the top of the sync directory. */
export const IGNORE_FILE = ".xrpignore";

export class IgnoreRules {
  /** Built-in rules plus the `.xrpignore` patterns (rules live in core so the website shares them). */
  private matcher = createIgnoreMatcher(null);

  constructor(private readonly syncDir: string) {}

  /** Loads the rules of `syncDir` (built-ins plus its `.xrpignore`, if any). */
  static async load(syncDir: string): Promise<IgnoreRules> {
    const rules = new IgnoreRules(syncDir);
    await rules.reload();
    return rules;
  }

  /** Re-reads `.xrpignore` (called when the watcher sees it change). A missing file = no extra rules. */
  async reload(): Promise<void> {
    try {
      this.matcher = createIgnoreMatcher(await readFile(join(this.syncDir, IGNORE_FILE), "utf8"));
    } catch {
      this.matcher = createIgnoreMatcher(null);
    }
  }

  /**
   * True when `relPath` is not a robot file. A path is also ignored when one of its
   * parent folders is (so `node_modules/a/b.js` is ignored through `node_modules`).
   */
  ignored(relPath: string, isDir: boolean): boolean {
    return this.matcher(relPath, isDir);
  }
}
