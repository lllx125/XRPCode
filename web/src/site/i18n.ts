// i18next instance: XRPWeb's translations (vendored by Coding Panel) plus ours.
// Same setup as XRPWeb's utils/i18n/index.ts. Coding Panel's vendored Blockly files
// import this module (alias rewrite `@/utils/i18n` -> `@/site/i18n`).
import i18n from "i18next";
import LanguageDetector from "i18next-browser-languagedetector";
import { initReactI18next, useTranslation } from "react-i18next";

import xrpwebEn from "@/vendor/xrpweb/locales/en/en.json";
import xrpwebEs from "@/vendor/xrpweb/locales/es/es.json";
import blocklyEn from "@/vendor/xrpweb/locales/en/blockly.json";
import blocklyEs from "@/vendor/xrpweb/locales/es/blockly.json";
import xrpcodeEn from "./locales/en/xrpcode.json";
import xrpcodeEs from "./locales/es/xrpcode.json";

/** Supported languages (XRPWeb's). */
export const LANGUAGES = ["en", "es"] as const;

// Our keys live under the top-level key `xrpcode`, so they never overwrite XRPWeb's
// (i18n.test.ts checks there is no overlap).
const resources = {
  en: { translation: { ...xrpwebEn, ...xrpcodeEn, blockly: blocklyEn } },
  es: { translation: { ...xrpwebEs, ...xrpcodeEs, blockly: blocklyEs } },
};

i18n
  .use(LanguageDetector) // stores the choice in localStorage["i18nextLng"]
  .use(initReactI18next)
  .init({
    resources,
    fallbackLng: "en",
    interpolation: { escapeValue: false },
  });

export default i18n;
export { useTranslation };

// Keep <html lang> in step with the UI language (accessibility, hyphenation, fonts).
if (typeof document !== "undefined") {
  const setLang = (lng: string) => {
    document.documentElement.lang = lng;
  };
  i18n.on("languageChanged", setLang);
  setLang(i18n.language || "en");
}
