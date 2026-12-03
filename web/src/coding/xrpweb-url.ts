// URL helper for the assets vendored from XRPWeb into `web/public/xrpweb/`
// (see specs/coding-panel.md -> "xrpweb-url.ts").

/** `window.location.origin`, read lazily so tests can change the location. */
function siteOrigin(): string {
  return window.location.origin;
}

/**
 * XRPWeb's public asset URLs are origin-relative (`/plugins/x/blocks.js`,
 * `drivers/qwiic_i2c/package.json`). This resolves them against `<origin>/xrpweb/`,
 * where the vendor script puts the files. Absolute `http(s)://` URLs pass through.
 */
export function xrpwebAssetUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${siteOrigin()}/xrpweb/${path.replace(/^\/+/, "")}`;
}
