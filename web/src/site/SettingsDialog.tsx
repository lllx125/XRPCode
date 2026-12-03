import { useState } from "react";
import { LANGUAGES, useTranslation } from "./i18n";
import { Modal } from "./Modal";
import { useTheme } from "./theme";
import type { ThemeChoice } from "./theme";

const LANGUAGE_NAMES: Record<string, string> = { en: "English", es: "Español" };

/** Port of XRPWeb's settings dialog: language and theme, applied on Save. */
export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { theme, setTheme } = useTheme();
  // Edits are held locally until Save; Cancel discards them.
  const [language, setLanguage] = useState(i18n.resolvedLanguage ?? i18n.language ?? "en");
  const [themeChoice, setThemeChoice] = useState<ThemeChoice>(theme);

  const save = async () => {
    await i18n.changeLanguage(language);
    setTheme(themeChoice);
    onClose();
  };

  return (
    <Modal title={t("xrpcode.settings.title")} onClose={onClose}>
      <label className="mb-3 block">
        <span className="mb-1 block text-sm">{t("xrpcode.settings.language")}</span>
        <select
          aria-label={t("xrpcode.settings.language")}
          className="w-full rounded border px-2 py-1 dark:bg-neutral-800"
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
        >
          {LANGUAGES.map((l) => (
            <option key={l} value={l}>
              {LANGUAGE_NAMES[l] ?? l}
            </option>
          ))}
        </select>
      </label>
      <label className="mb-4 block">
        <span className="mb-1 block text-sm">{t("xrpcode.settings.theme")}</span>
        <select
          aria-label={t("xrpcode.settings.theme")}
          className="w-full rounded border px-2 py-1 dark:bg-neutral-800"
          value={themeChoice}
          onChange={(e) => setThemeChoice(e.target.value as ThemeChoice)}
        >
          <option value="light">{t("xrpcode.settings.themeLight")}</option>
          <option value="dark">{t("xrpcode.settings.themeDark")}</option>
          <option value="system">{t("xrpcode.settings.themeSystem")}</option>
        </select>
      </label>
      <div className="flex justify-end gap-2">
        <button className="rounded border px-3 py-1" onClick={onClose}>
          {t("xrpcode.settings.cancel")}
        </button>
        <button className="rounded bg-blue-600 px-3 py-1 text-white" onClick={save}>
          {t("xrpcode.settings.save")}
        </button>
      </div>
    </Modal>
  );
}
