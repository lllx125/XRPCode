// Tab strip above the editor (XRPWeb uses FlexLayout tabs; we keep a plain strip).
import { useTranslation } from "@/site/i18n";
import { baseName } from "./file-source";
import type { Tab } from "./store";

export function EditorTabs({ tabs, activePath, onSelect, onClose }: { tabs: Tab[]; activePath: string | null; onSelect: (path: string) => void; onClose: (path: string) => void }) {
  const { t } = useTranslation();
  return (
    <div role="tablist" className="flex overflow-x-auto border-b border-line bg-surface text-sm">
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
  );
}
