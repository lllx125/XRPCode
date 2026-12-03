// Small building blocks shared by the coding dialogs.
import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { useTranslation } from "@/site/i18n";
import { isSystemPath } from "@xrpcode/core";
import { baseName, joinPath, parentOf, type FileSource } from "../file-source";

export const inputClass =
  "w-full rounded border border-neutral-300 bg-white px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-800";

export function Button({ primary, className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return (
    <button
      {...props}
      className={`rounded px-3 py-1 text-sm disabled:opacity-50 ${
        primary ? "bg-blue-600 text-white hover:bg-blue-700" : "border border-neutral-300 hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
      } ${className}`}
    />
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="mb-3 block text-sm">
      <span className="mb-1 block font-medium">{label}</span>
      {children}
    </label>
  );
}

export function ErrorLine({ message }: { message: string | null }) {
  return message ? (
    <p role="alert" className="mb-2 text-sm text-red-600">
      {message}
    </p>
  ) : null;
}

/** Footer with the Cancel / confirm buttons of every dialog. */
export function Actions({ onClose, confirm, disabled, onConfirm }: { onClose: () => void; confirm: string; disabled?: boolean; onConfirm: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="mt-4 flex justify-end gap-2">
      <Button onClick={onClose}>{t("xrpcode.coding.cancel", "Cancel")}</Button>
      <Button primary disabled={disabled} onClick={onConfirm}>
        {confirm}
      </Button>
    </div>
  );
}

/** Folder chooser: shows the sub-folders of the current folder; click to enter, ".." to go up. */
export function FolderPicker({ source, value, onChange }: { source: FileSource; value: string; onChange: (folder: string) => void }) {
  const { t } = useTranslation();
  const [dirs, setDirs] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    source
      .list(value)
      .then((entries) => alive && setDirs(entries.filter((e) => e.type === "dir" && !isSystemPath(joinPath(value, e.name))).map((e) => e.name)))
      .catch(() => alive && setDirs([]));
    return () => {
      alive = false;
    };
  }, [source, value]);
  return (
    <div className="rounded border border-neutral-300 p-1 text-sm dark:border-neutral-700" aria-label={t("xrpcode.coding.folder", "Folder")}>
      <div className="px-1 pb-1 font-mono text-xs">{value}</div>
      <ul className="max-h-32 overflow-auto">
        {value !== "/" && (
          <li>
            <button className="w-full px-1 text-left hover:bg-neutral-100 dark:hover:bg-neutral-800" onClick={() => onChange(parentOf(value))}>
              ..
            </button>
          </li>
        )}
        {dirs.map((d) => (
          <li key={d}>
            <button className="w-full px-1 text-left hover:bg-neutral-100 dark:hover:bg-neutral-800" onClick={() => onChange(joinPath(value, d))}>
              {d}/
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export { baseName };
