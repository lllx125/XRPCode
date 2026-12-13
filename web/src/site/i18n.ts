// i18next instance (English only, #86): XRPWeb's translations (vendored by Coding Panel)
// plus ours. Coding Panel's vendored Blockly files import this module (alias rewrite
// `@/utils/i18n` -> `@/site/i18n`).
import i18n from "i18next";
import { initReactI18next, useTranslation } from "react-i18next";

import xrpwebEn from "@/vendor/xrpweb/locales/en/en.json";
import blocklyEn from "@/vendor/xrpweb/locales/en/blockly.json";
import xrpcodeEn from "./locales/en/xrpcode.json";

/** Supported languages (English only). */
export const LANGUAGES = ["en"] as const;

// Our keys live under the top-level key `xrpcode`, so they never overwrite XRPWeb's
// (i18n.test.ts checks there is no overlap).
const resources = {
  en: { translation: { ...xrpwebEn, ...xrpcodeEn, blockly: blocklyEn } },
};

i18n
  .use(initReactI18next)
  .init({
    resources,
    lng: "en",
    fallbackLng: "en",
    interpolation: { escapeValue: false },
  });

export default i18n;
export { useTranslation };

// Keep <html lang> set to English (accessibility, hyphenation, fonts).
if (typeof document !== "undefined") {
  document.documentElement.lang = "en";
}
