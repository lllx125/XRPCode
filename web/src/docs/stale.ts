// Recovery for tabs running an older deploy (specs/doc.md -> Rendered pages, issue #48).
//
// A tab opened before a deploy keeps the old JS bundle. When it navigates
// client-side to a page the new deploy added, the route data comes from the
// new deploy but the docs collection in the old bundle has no such page. A
// single full reload fetches the new deploy's assets and fixes it.

const KEY_PREFIX = "xrpcode-docs-reload:";

/**
 * Reloads the page once for a docs page missing from the client bundle.
 *
 * Returns `true` when a reload was triggered. Returns `false` when this path was
 * already reloaded once (the page really is missing) or storage is unusable, so
 * the caller shows an error instead; this never reloads in a loop.
 */
export function reloadForMissingPage(
  path: string,
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> = sessionStorage,
  reload: () => void = () => location.reload(),
): boolean {
  const key = KEY_PREFIX + path;
  try {
    if (storage.getItem(key) === null) {
      storage.setItem(key, "1");
      reload();
      return true;
    }
    // Second time for this path: give up and let the next visit try again.
    storage.removeItem(key);
    return false;
  } catch {
    // Private mode or blocked storage: we could not remember the reload, so
    // treat it as already done rather than risk a reload loop.
    return false;
  }
}
