import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

// XRPWeb's locale files are vendored by Coding Panel's script; small fixtures stand in.
vi.mock("@/vendor/xrpweb/locales/en/en.json", () => ({ default: { newFile: "New File", onlyEnglish: "Only in English" } }));
vi.mock("@/vendor/xrpweb/locales/en/blockly.json", () => ({ default: { x: "x" } }));

import i18n, { LANGUAGES } from "../../../web/src/site/i18n";
import en from "../../../web/src/site/locales/en/xrpcode.json";

const root = path.resolve(__dirname, "../../..");
const vendoredEn = path.join(root, "web/src/vendor/xrpweb/locales/en/en.json");

describe("i18n", () => {
  it("our keys never overlap XRPWeb's (all under the top-level key `xrpcode`)", () => {
    expect(Object.keys(en)).toEqual(["xrpcode"]);
    if (existsSync(vendoredEn)) {
      const xrpweb = JSON.parse(readFileSync(vendoredEn, "utf8"));
      expect(Object.keys(xrpweb)).not.toContain("xrpcode");
    }
  });

  it("uses English only and sets <html lang='en'>", () => {
    expect(LANGUAGES).toEqual(["en"]);
    expect(i18n.language).toBe("en");
    expect(i18n.t("newFile")).toBe("New File");
    expect(i18n.t("xrpcode.nav.agent")).toBe("Agent");
    expect(document.documentElement.lang).toBe("en");
  });
});
