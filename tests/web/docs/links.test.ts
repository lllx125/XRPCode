// Tests for web/src/docs/links.ts (specs/doc.md -> Tests -> links.test.ts).
import { describe, expect, it, vi } from "vitest";
import { docsLinkHref } from "@/docs/links";

const PAGES: Record<string, string> = {
  "./bluetooth.md": "/docs/issues/bluetooth",
  "./users-guide/index.md": "/docs/x/users-guide",
  "../a.md#h": "/docs/a#h",
};
const resolve = (h: string) => PAGES[h] ?? h;

describe("docsLinkHref", () => {
  it("resolves relative page links to page URLs", () => {
    expect(docsLinkHref("bluetooth.md", resolve)).toBe("/docs/issues/bluetooth");
    expect(docsLinkHref("./bluetooth.md", resolve)).toBe("/docs/issues/bluetooth");
    expect(docsLinkHref("users-guide/index.md", resolve)).toBe("/docs/x/users-guide");
    expect(docsLinkHref("../a.md#h", resolve)).toBe("/docs/a#h");
  });

  it("leaves external, anchor, absolute and empty hrefs alone", () => {
    const spy = vi.fn(resolve);
    for (const href of ["https://x/y.md", "mailto:a@b", "#top", "/docs/z", ""]) {
      expect(docsLinkHref(href, spy)).toBe(href);
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it("keeps the original href when no page matches", () => {
    expect(docsLinkHref("file.py", resolve)).toBe("file.py");
  });
});
