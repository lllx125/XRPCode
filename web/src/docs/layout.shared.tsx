// Options shared by the docs layouts (specs/doc.md -> layout.shared.tsx).
import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";

export const GITHUB_URL = "https://github.com/lllx125/XRPCode";

export function baseOptions(): BaseLayoutProps {
  return {
    nav: { title: "XRPCode Docs", url: "/" },
    githubUrl: GITHUB_URL,
    links: [{ text: "Robots", url: "/" }],
  };
}
