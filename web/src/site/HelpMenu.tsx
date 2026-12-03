import { BookOpen, Bug, ExternalLink, GraduationCap, HelpCircle, History, LifeBuoy, ScrollText, ShieldCheck, Code2 } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { docsPageExists } from "@/docs/pages";
import { ChangelogDialog, useChangelogPopup } from "./ChangelogDialog";
import { useTranslation } from "./i18n";

interface Entry {
  key: string;
  label: string;
  href?: string;
  onClick?: () => void;
  /** Decorative leading icon. */
  icon: ReactNode;
}

const ICON = { size: 16, "aria-hidden": true, className: "shrink-0 text-muted" } as const;

/** Help dropdown: XRPWeb's entries in XRPWeb's order, plus our docs. */
export function HelpMenu() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [changelogOpen, setChangelogOpen] = useChangelogPopup();

  // Labels reuse XRPWeb's translation keys; the default is the English text.
  const entries: Entry[] = [
    { key: "userGuide", label: t("userGuide", "User Guide"), href: "https://xrpusersguide.readthedocs.io/en/latest/course/introduction.html", icon: <BookOpen {...ICON} /> },
    { key: "apiReference", label: t("apiReference", "API Reference"), href: "https://open-stem.github.io/XRP_MicroPython/", icon: <Code2 {...ICON} /> },
    { key: "curriculum", label: t("curriculum", "Curriculum"), href: "https://introtoroboticsv2.readthedocs.io/en/latest/", icon: <GraduationCap {...ICON} /> },
    { key: "userHelpForum", label: t("userHelpForum", "User Help Forum"), href: "https://xrp.discourse.group/", icon: <LifeBuoy {...ICON} /> },
    { key: "docs", label: t("xrpcode.help.xrpcodeDocs"), href: "/docs", icon: <ScrollText {...ICON} /> },
    { key: "bugs-submission", label: t("bugs-submission", "Submit a bug"), href: "https://github.com/lllx125/XRPCode/issues", icon: <Bug {...ICON} /> },
    { key: "changeLog", label: t("changeLog", "Change Log"), onClick: () => setChangelogOpen(true), icon: <History {...ICON} /> },
  ];
  // Privacy only when a docs page for it exists (the official policy does not describe this site).
  if (docsPageExists("privacy")) {
    entries.push({ key: "privacyPolicy", label: t("privacyPolicy", "Privacy Policy"), href: "/docs/privacy", icon: <ShieldCheck {...ICON} /> });
  }

  return (
    <div className="relative">
      <button className="icon-btn" aria-label={t("xrpcode.topbar.help")} title={t("xrpcode.topbar.help")} onClick={() => setOpen((o) => !o)}>
        <HelpCircle size={20} />
      </button>
      {open && (
        <ul role="menu" className="card absolute right-0 z-40 mt-2 w-60 animate-fade-in p-1.5 shadow-pop">
          {entries.map((e) => (
            <li key={e.key} role="none">
              {e.href ? (
                <a
                  role="menuitem"
                  className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-fg transition-colors hover:bg-surface-2"
                  href={e.href}
                  // External links and the docs open in a new tab.
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => setOpen(false)}
                >
                  {e.icon}
                  <span className="flex-1">{e.label}</span>
                  <ExternalLink size={12} aria-hidden="true" className="text-muted opacity-60" />
                </a>
              ) : (
                <button
                  role="menuitem"
                  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-fg transition-colors hover:bg-surface-2"
                  onClick={() => {
                    setOpen(false);
                    e.onClick?.();
                  }}
                >
                  {e.icon}
                  <span className="flex-1">{e.label}</span>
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
