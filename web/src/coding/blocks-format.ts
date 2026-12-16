// Reading and writing the official `.blocks` file format
// (specs/coding-panel.md -> "blocks-format.ts").
//
// A `.blocks` file is valid Python: the generated program, a timestamp comment, and the
// Blockly workspace JSON on one comment line. The robot can therefore run the file
// directly, and the official IDE can still load the workspace back.

/** Prefix of the comment line that carries the workspace JSON. */
export const BLOCKS_MARKER = "##XRPBLOCKS ";

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Local time as `YYYY-MM-DD HH:mm:ss`. (XRPWeb's moment pattern `HH:MM:SS` prints the
 * month and fractional seconds by mistake; the line is a comment, so the fix is harmless.)
 */
export function timestamp(d: Date): string {
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
}

/** Builds the file text from the generated Python and the serialized workspace. */
export function serializeBlocks(python: string, workspaceJson: string, now: Date = new Date()): string {
  return python + "\n\n\n## " + timestamp(now) + "\n" + BLOCKS_MARKER + workspaceJson;
}

/**
 * Extracts the workspace JSON: the text after the *last* marker, or the whole text when
 * it is a bare JSON file (the oldest official format). `null` when neither applies.
 */
export function parseBlocks(text: string): { workspaceJson: string | null } {
  const at = text.lastIndexOf(BLOCKS_MARKER);
  if (at >= 0) return { workspaceJson: text.slice(at + BLOCKS_MARKER.length).trim() };
  if (text.trimStart().startsWith('{"blocks":{')) return { workspaceJson: text.trim() };
  return { workspaceJson: null };
}

/**
 * The Python part of a `.blocks` file (issue #159, "Convert to Python"): everything before
 * the timestamp line that precedes the marker, with one final newline. A file without the
 * marker is plain Python and is returned as is; the bare-JSON format has no Python (`""`).
 */
export function blocksPython(text: string): string {
  const marker = text.lastIndexOf(BLOCKS_MARKER);
  if (marker < 0) return parseBlocks(text).workspaceJson === null ? text : "";
  const cut = text.lastIndexOf("\n\n\n## ", marker);
  const python = cut >= 0 ? text.slice(0, cut) : text.slice(0, marker);
  return python.trimEnd() + "\n";
}
