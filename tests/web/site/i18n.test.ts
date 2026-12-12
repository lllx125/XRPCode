import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

// XRPWeb's locale files are vendored by Coding Panel's script; small fixtures stand in.
vi.mock("@/vendor/xrpweb/locales/en/en.json", () => ({ default: { newFile: "New File", onlyEnglish: "Only in English" } }));
vi.mock("@/vendor/xrpweb/locales/es/es.json", () => ({ default: { newFile: "Nuevo archivo" } }));
vi.mock("@/vendor/xrpweb/locales/en/blockly.json", () => ({ default: { x: "x" } }));
vi.mock("@/vendor/xrpweb/locales/es/blockly.json", () => ({ default: { x: "x" } }));

import i18n from "../../../web/src/site/i18n";
import en from "../../../web/src/site/locales/en/xrpcode.json";
import es from "../../../web/src/site/locales/es/xrpcode.json";

const root = path.resolve(__dirname, "../../..");
const vendoredEn = path.join(root, "web/src/vendor/xrpweb/locales/en/en.json");

/** Dotted paths of every leaf string of a nested object. */
function leafKeys(obj: Record<string, unknown>, prefix = ""): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    typeof v === "object" && v !== null ? leafKeys(v as Record<string, unknown>, prefix + k + ".") : [prefix + k],
  );
}

/** Dotted path -> leaf string. */
function leaves(obj: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(leafKeys(obj).map((k) => [k, k.split(".").reduce<unknown>((o, p) => (o as Record<string, unknown>)[p], obj) as string]));
}

/** Words that are the same in English and Spanish (brand and technical names). */
const SAME_WORDS = /USB|Wi-Fi|Bluetooth|XRPLib|XRPCode|xrpVibe|XRPVibe|Python|Blockly|Control|Robot|Chat|Codex|Claude|ChatGPT|OpenAI|Anthropic|API|SSID|GHz|ZIP/g;

describe("i18n", () => {
  it("our keys never overlap XRPWeb's (all under the top-level key `xrpcode`)", () => {
    expect(Object.keys(en)).toEqual(["xrpcode"]);
    expect(Object.keys(es)).toEqual(["xrpcode"]);
    if (existsSync(vendoredEn)) {
      const xrpweb = JSON.parse(readFileSync(vendoredEn, "utf8"));
      expect(Object.keys(xrpweb)).not.toContain("xrpcode");
    }
  });

  it("every key in en/xrpcode.json exists in es/xrpcode.json", () => {
    const spanish = new Set(leafKeys(es));
    expect(leafKeys(en).filter((k) => !spanish.has(k))).toEqual([]);
  });

  it("no es value is an untranslated English copy (brand and technical names excepted)", () => {
    const enLeaves = leaves(en);
    const esLeaves = leaves(es);
    const copies = Object.keys(enLeaves).filter((k) => {
      if (esLeaves[k] !== enLeaves[k]) return false;
      // Nothing to translate once placeholders, brand words and punctuation are removed.
      const rest = enLeaves[k].replace(/\{\{[^}]*\}\}/g, "").replace(SAME_WORDS, "");
      return /\p{L}/u.test(rest);
    });
    expect(copies).toEqual([]);
  });

  it("changeLanguage('es') translates XRPWeb keys and updates <html lang>", async () => {
    await i18n.changeLanguage("en");
    expect(i18n.t("newFile")).toBe("New File");
    await i18n.changeLanguage("es");
    expect(i18n.t("newFile")).toBe("Nuevo archivo");
    expect(i18n.t("xrpcode.nav.agent")).toBe("Agente");
    expect(document.documentElement.lang).toBe("es");
  });

  it("falls back to English for a key missing in es", async () => {
    await i18n.changeLanguage("es");
    expect(i18n.t("onlyEnglish")).toBe("Only in English");
  });
});
