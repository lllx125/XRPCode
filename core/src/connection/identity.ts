/**
 * Robot identity rules: short ids, names and URL slugs
 * (see `specs/connection.md` → "Concepts and rules" and "identity.ts").
 */

import type { RobotSummary } from "./types";

/** 1–24 characters of `a–z`, digits and `-`, starting and ending with a letter or digit. */
const NAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,22}[a-z0-9])?$/;
const ID_RE = /^[0-9a-fA-F]{16}$/;
const SHORT_ID_RE = /^[0-9a-f]{5}$/;

/**
 * Short id of a robot id: `id[11:16]` (the last 5 hex characters), the same
 * suffix the official Bluetooth name uses (`XRP-<short id>`).
 * Throws when `id` is not 16 hex characters.
 */
export function shortIdFromId(id: string): string {
  if (!ID_RE.test(id)) throw new Error("Invalid robot id: " + JSON.stringify(id));
  return id.toLowerCase().slice(11, 16);
}

/** Default robot name: `xrp-<short id>`. */
export function defaultName(shortId: string): string {
  return "xrp-" + shortId;
}

/** True when `name` follows the robot name rules. */
export function isValidName(name: string): boolean {
  return NAME_RE.test(name);
}

/**
 * Turns free text into a valid name when possible: lowercase, runs of other
 * characters become one `-`, `-` trimmed at both ends, cut to 24 characters.
 * Returns `""` when nothing is left.
 */
export function normalizeName(input: string): string {
  let name = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  // Cutting may leave a trailing "-", which a name may not end with.
  name = name.slice(0, 24).replace(/-+$/, "");
  return name;
}

/** URL slug `<name>-<short id>`. */
export function formatSlug(name: string, shortId: string): string {
  return name + "-" + shortId;
}

/**
 * Splits `<name>-<short id>`. The last 5 characters must be lowercase hex and
 * preceded by `-`, and the rest must be a valid name; otherwise `null`.
 */
export function parseSlug(slug: string): { name: string; shortId: string } | null {
  if (slug.length < 7 || slug[slug.length - 6] !== "-") return null;
  const shortId = slug.slice(-5);
  const name = slug.slice(0, -6);
  if (!SHORT_ID_RE.test(shortId) || !isValidName(name)) return null;
  return { name, shortId };
}

/** Newest first; robots never seen sort last. */
function byLastSeenDesc(a: RobotSummary, b: RobotSummary): number {
  return (b.lastSeen ?? -Infinity) - (a.lastSeen ?? -Infinity);
}

/**
 * Robots matching a URL slug, best match first. Supports `/<name>-<short id>`
 * and the name-only `/<name>`:
 *  1. A parsable slug whose short id matches some robots → those robots,
 *     name matches first, then newest first.
 *  2. Otherwise, a valid name → the robots with exactly that name, newest first
 *     (a name that happens to end in `-<5 hex>` lands here when no short id matches).
 *  3. Otherwise `[]`.
 * The caller shows a picker when more than one robot is returned.
 */
export function resolveSlug(slug: string, robots: RobotSummary[]): RobotSummary[] {
  const parsed = parseSlug(slug);
  if (parsed) {
    const sameShortId = robots.filter((r) => r.shortId === parsed.shortId);
    if (sameShortId.length > 0) {
      return sameShortId.sort((a, b) => {
        const nameA = a.name === parsed.name ? 0 : 1;
        const nameB = b.name === parsed.name ? 0 : 1;
        return nameA - nameB || byLastSeenDesc(a, b);
      });
    }
  }
  if (isValidName(slug)) {
    return robots.filter((r) => r.name === slug).sort(byLastSeenDesc);
  }
  return [];
}

/** `"XRP-0c85e"` → `"0c85e"`; `null` unless the name is `XRP-` + 5 hex characters. */
export function shortIdFromBleName(deviceName: string): string | null {
  const m = /^XRP-([0-9a-fA-F]{5})$/.exec(deviceName);
  return m ? m[1].toLowerCase() : null;
}
