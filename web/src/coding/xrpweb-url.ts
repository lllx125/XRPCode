// URL helper for the assets vendored from XRPWeb into `web/public/xrpweb/`
// (see specs/coding-panel.md -> "xrpweb-url.ts").

/** Origin the site assets are loaded from; `null` = the page's own origin (the default). */
let configuredOrigin: string | null = null;

/**
 * Sets the origin that site assets (`/xrpweb/*`, workers) are loaded from. The robot-page
 * bundle (issue #87) runs on the robot's `http://` origin but its assets live on the site,
 * so it sets this to its own script's origin before rendering.
 */
export function setAssetOrigin(origin: string): void {
  configuredOrigin = origin.replace(/\/+$/, "");
}

/** The configured asset origin, else `window.location.origin` (read lazily so tests can change it). */
export function assetOrigin(): string {
  return configuredOrigin ?? window.location.origin;
}

/**
 * XRPWeb's public asset URLs are origin-relative (`/plugins/x/blocks.js`,
 * `drivers/qwiic_i2c/package.json`). This resolves them against `<assetOrigin()>/xrpweb/`,
 * where the vendor script puts the files. Absolute `http(s)://` URLs pass through.
 */
export function xrpwebAssetUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${assetOrigin()}/xrpweb/${path.replace(/^\/+/, "")}`;
}
