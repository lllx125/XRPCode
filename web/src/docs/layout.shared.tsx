// Options shared by the docs layouts (specs/doc.md -> layout.shared.tsx).
import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";

/** Repository URL, used by the "Edit on GitHub" page option. */
export const GITHUB_URL = "https://github.com/lllx125/XRPCode";

/**
 * Docs chrome: the "XRPCode" title goes back to the robot selection page. No GitHub link,
 * no extra nav links and no theme switch: the docs follow the site theme (Site's toggle / OS).
 */
export function baseOptions(): BaseLayoutProps {
  return {
    nav: { title: "XRPCode", url: "/" },
    themeSwitch: { enabled: false },
  };
}
