import { useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import changelog from "../../CHANGELOG.md?raw";
import { useTranslation } from "./i18n";
import { Modal } from "./Modal";

const SEEN_KEY = "xrpcode.seenVersion";

/** Release notes from web/CHANGELOG.md; links open in a new tab. */
export function ChangelogDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Modal title={t("xrpcode.changelog.title")} onClose={onClose}>
      <div className="max-h-[60vh] overflow-y-auto pr-1 text-sm leading-relaxed text-fg [&_a]:text-brand [&_h1]:mb-2 [&_h1]:text-lg [&_h1]:font-semibold [&_h2]:mb-1 [&_h2]:mt-4 [&_h2]:text-base [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:font-semibold [&_li]:my-0.5 [&_ul]:list-disc [&_ul]:pl-5 [&_p]:my-2 [&_code]:rounded [&_code]:bg-surface-2 [&_code]:px-1 [&_code]:font-mono">
        <ReactMarkdown
          components={{
            a: ({ children, href }) => (
              <a href={href} target="_blank" rel="noreferrer" className="text-brand underline underline-offset-2 hover:opacity-80">
                {children}
              </a>
            ),
          }}
        >
          {changelog}
        </ReactMarkdown>
      </div>
      <div className="mt-4 flex justify-end">
        <button className="btn btn-secondary" onClick={onClose}>
          {t("xrpcode.changelog.close")}
        </button>
      </div>
    </Modal>
  );
}

/**
 * Open state of the changelog dialog, including the popup after an update: when
 * VITE_SITE_VERSION differs from the stored one the dialog opens once and the version
 * is stored. No popup on the very first visit (no stored version) or for an empty changelog.
 */
export function useChangelogPopup(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const current = import.meta.env.VITE_SITE_VERSION as string | undefined;
    if (!current) return;
    try {
      const seen = localStorage.getItem(SEEN_KEY);
      if (seen === current) return;
      localStorage.setItem(SEEN_KEY, current);
      if (seen !== null && changelog.trim() !== "") setOpen(true);
    } catch {
      /* storage unavailable: skip the popup */
    }
  }, []);
  return [open, setOpen];
}
