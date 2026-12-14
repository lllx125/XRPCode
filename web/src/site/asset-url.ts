// Shared site asset URL helper: resolves `/...` paths against the site's origin
// (on the robot-served page, `setAssetOrigin` points this at the Vercel site origin).

/** Origin site assets are loaded from; `null` = the current page's own origin. */
let configuredOrigin: string | null = null;

/** Sets the origin site assets are loaded from (called by the robot-page bundle). */
export function setAssetOrigin(origin: string): void {
  configuredOrigin = origin.replace(/\/+$/, "");
}

/** Configured asset origin, else `window.location.origin` (empty string in SSR/Node). */
export function assetOrigin(): string {
  if (configuredOrigin !== null) return configuredOrigin;
  return typeof window !== "undefined" ? window.location.origin : "";
}

/** Resolves a site-root path (e.g. `/models/xrp/xrp.glb` or `firmware-loader/...`) against `assetOrigin()`. */
export function siteAssetUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${assetOrigin()}/${path.replace(/^\/+/, "")}`;
}
