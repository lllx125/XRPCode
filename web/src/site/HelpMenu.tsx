import { HelpCircle } from "lucide-react";
import { useState } from "react";
import { docsPageExists } from "@/docs/pages";
import { ChangelogDialog, useChangelogPopup } from "./ChangelogDialog";
import { useTranslation } from "./i18n";

interface Entry {
  key: string;
  label: string;
  href?: string;
  onClick?: () => void;
}

/** Help dropdown: XRPWeb's entries in XRPWeb's order, plus our docs. */
export function HelpMenu() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [changelogOpen, setChangelogOpen] = useChangelogPopup();

  // Labels reuse XRPWeb's translation keys; the default is the English text.
  const entries: Entry[] = [
    { key: "userGuide", label: t("userGuide", "User Guide"), href: "https://xrpusersguide.readthedocs.io/en/latest/course/introduction.html" },
    { key: "apiReference", label: t("apiReference", "API Reference"), href: "https://open-stem.github.io/XRP_MicroPython/" },
    { key: "curriculum", label: t("curriculum", "Curriculum"), href: "https://introtoroboticsv2.readthedocs.io/en/latest/" },
    { key: "userHelpForum", label: t("userHelpForum", "User Help Forum"), href: "https://xrp.discourse.group/" },
    { key: "docs", label: t("xrpcode.help.xrpcodeDocs"), href: "/docs" },
    { key: "bugs-submission", label: t("bugs-submission", "Submit a bug"), href: "https://github.com/lllx125/XRPCode/issues" },
    { key: "changeLog", label: t("changeLog", "Change Log"), onClick: () => setChangelogOpen(true) },
  ];
  // Privacy only when a docs page for it exists (the official policy does not describe this site).
  if (docsPageExists("privacy")) {
    entries.push({ key: "privacyPolicy", label: t("privacyPolicy", "Privacy Policy"), href: "/docs/privacy" });
  }

  return (
    <div className="relative">
      <button aria-label={t("xrpcode.topbar.help")} title={t("xrpcode.topbar.help")} onClick={() => setOpen((o) => !o)}>
        <HelpCircle size={20} />
      </button>
      {open && (
        <ul role="menu" className="absolute right-0 z-40 mt-2 w-56 rounded border bg-white py-1 shadow dark:bg-neutral-900">
          {entries.map((e) => (
            <li key={e.key} role="none">
              {e.href ? (
                <a
                  role="menuitem"
                  className="block px-3 py-1 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  href={e.href}
                  // External links and the docs open in a new tab.
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => setOpen(false)}
                >
                  {e.label}
                </a>
              ) : (
                <button
                  role="menuitem"
                  className="block w-full px-3 py-1 text-left hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  onClick={() => {
                    setOpen(false);
                    e.onClick?.();
                  }}
                >
                  {e.label}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {changelogOpen && <ChangelogDialog onClose={() => setChangelogOpen(false)} />}
    </div>
  );
}
