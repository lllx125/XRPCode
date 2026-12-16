// Tab strip above the editor (XRPWeb uses FlexLayout tabs; we keep a plain strip).
import { Eye, EyeOff } from "lucide-react";
import { useTranslation } from "@/site/i18n";
import { baseName } from "./file-source";
import type { Tab } from "./store";

export function EditorTabs({
  tabs,
  activePath,
  onSelect,
  onClose,
  markdownPreview,
  onToggleMarkdownPreview,
}: {
  tabs: Tab[];
  activePath: string | null;
  onSelect: (path: string) => void;
  onClose: (path: string) => void;
  /** Whether the `.md` preview is shown (#159); the toggle appears only for `.md` tabs. */
  markdownPreview?: boolean;
  onToggleMarkdownPreview?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex border-b border-line bg-surface text-sm">
    <div role="tablist" className="flex min-w-0 flex-1 overflow-x-auto">
      {tabs.map((tab) => (
        <div
          key={tab.path}
          role="tab"
          aria-selected={tab.path === activePath}
          title={tab.path}
          className={`group -mb-px flex cursor-pointer items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-1.5 transition-colors ${
            tab.path === activePath ? "border-brand bg-bg text-fg" : "border-transparent text-muted hover:bg-surface-2 hover:text-fg"
          }`}
          onClick={() => onSelect(tab.path)}
        >
          <span>
            {baseName(tab.path)}
            {tab.dirty ? " •" : ""}
          </span>
          <button
            aria-label={t("xrpcode.coding.closeTab", "Close {{name}}", { name: baseName(tab.path) })}
            className="rounded px-1 text-muted hover:bg-line hover:text-fg"
            onClick={(e) => {
              e.stopPropagation();
              onClose(tab.path);
            }}
          >
            ×
          </button>
        </div>
      ))}
    </div>
    {onToggleMarkdownPreview && activePath?.toLowerCase().endsWith(".md") && (
      <button
        className="icon-btn mx-1 self-center"
        aria-label={t("xrpcode.coding.toggleMarkdownPreview", "Toggle markdown preview")}
        aria-pressed={!!markdownPreview}
        title={t("xrpcode.coding.toggleMarkdownPreview", "Toggle markdown preview")}
        onClick={onToggleMarkdownPreview}
      >
        {markdownPreview ? <Eye size={15} aria-hidden /> : <EyeOff size={15} aria-hidden />}
      </button>
    )}
    </div>
  );
}
