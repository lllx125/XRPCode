// Tab strip above the editor (XRPWeb uses FlexLayout tabs; we keep a plain strip).
import { useTranslation } from "@/site/i18n";
import { baseName } from "./file-source";
import type { Tab } from "./store";

export function EditorTabs({ tabs, activePath, onSelect, onClose }: { tabs: Tab[]; activePath: string | null; onSelect: (path: string) => void; onClose: (path: string) => void }) {
  const { t } = useTranslation();
  return (
    <div role="tablist" className="flex overflow-x-auto border-b border-neutral-300 text-sm dark:border-neutral-700">
      {tabs.map((tab) => (
        <div
          key={tab.path}
          role="tab"
          aria-selected={tab.path === activePath}
          title={tab.path}
          className={`flex cursor-pointer items-center gap-1 whitespace-nowrap px-3 py-1 ${tab.path === activePath ? "bg-neutral-100 dark:bg-neutral-800" : ""}`}
          onClick={() => onSelect(tab.path)}
        >
          <span>
            {baseName(tab.path)}
            {tab.dirty ? " •" : ""}
          </span>
          <button
            aria-label={t("xrpcode.coding.closeTab", "Close {{name}}", { name: baseName(tab.path) })}
            className="rounded px-1 hover:bg-neutral-300 dark:hover:bg-neutral-700"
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
