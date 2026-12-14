// URL helper for the assets vendored from XRPWeb into `web/public/xrpweb/`
// (see specs/coding-panel.md -> "xrpweb-url.ts").
import { assetOrigin, setAssetOrigin } from "@/site/asset-url";

export { assetOrigin, setAssetOrigin };

/**
 * XRPWeb's public asset URLs are origin-relative (`/plugins/x/blocks.js`,
 * `drivers/qwiic_i2c/package.json`). This resolves them against `<assetOrigin()>/xrpweb/`,
 * where the vendor script puts the files. Absolute `http(s)://` URLs pass through.
 */
export function xrpwebAssetUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${assetOrigin()}/xrpweb/${path.replace(/^\/+/, "")}`;
}
