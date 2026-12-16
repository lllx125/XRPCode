/** Git state of a linked folder, as reported by the local app (see `specs/coding-panel.md` -> "core/src/workspace/git-types.ts"). */
export interface GitStatus {
  /** False when the folder is not inside a Git work tree (all other fields are empty). */
  isRepo: boolean;
  branch: string | null;
  /** URL of `origin`, or null. */
  remote: string | null;
  ahead: number;
  behind: number;
  /** Uncommitted changes (tracked or untracked). */
  dirty: boolean;
}
