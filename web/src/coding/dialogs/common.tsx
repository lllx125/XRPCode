// Small building blocks shared by the coding dialogs.
import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { useTranslation } from "@/site/i18n";
import { isSystemPath } from "@xrpcode/core";
import { baseName, joinPath, parentOf, type FileSource } from "../file-source";

/** Text input / select styling: the shared `.input` design-system class. */
export const inputClass = "input";

export function Button({ primary, className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return (
    <button
      {...props}
      className={`btn ${primary ? "btn-primary" : "btn-secondary"} ${className}`}
    />
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="mb-3 block">
      <span className="label mb-1 block">{label}</span>
      {children}
    </label>
  );
}

export function ErrorLine({ message }: { message: string | null }) {
  return message ? (
    <p role="alert" className="banner banner-danger mb-2">
      {message}
    </p>
  ) : null;
}

/** Footer with the Cancel / confirm buttons of every dialog. */
export function Actions({ onClose, confirm, disabled, onConfirm }: { onClose: () => void; confirm: string; disabled?: boolean; onConfirm: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="mt-5 flex justify-end gap-2">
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
    <div className="rounded-lg border border-line bg-surface-2 p-1 text-sm" aria-label={t("xrpcode.coding.folder", "Folder")}>
      <div className="px-1 pb-1 font-mono text-xs text-muted">{value}</div>
      <ul className="max-h-32 overflow-auto">
        {value !== "/" && (
          <li>
            <button className="w-full rounded px-1.5 py-0.5 text-left hover:bg-brand-soft hover:text-brand" onClick={() => onChange(parentOf(value))}>
              ..
            </button>
          </li>
        )}
        {dirs.map((d) => (
          <li key={d}>
            <button className="w-full rounded px-1.5 py-0.5 text-left hover:bg-brand-soft hover:text-brand" onClick={() => onChange(joinPath(value, d))}>
              {d}/
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export { baseName };
