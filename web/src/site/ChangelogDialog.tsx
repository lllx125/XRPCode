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
      <div className="prose prose-sm dark:prose-invert">
        <ReactMarkdown
          components={{
            a: ({ children, href }) => (
              <a href={href} target="_blank" rel="noreferrer" className="text-blue-600 underline">
                {children}
              </a>
            ),
          }}
        >
          {changelog}
        </ReactMarkdown>
      </div>
      <div className="mt-4 flex justify-end">
        <button className="rounded border px-3 py-1" onClick={onClose}>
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
