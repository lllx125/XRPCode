// ZIP backup and restore dialogs (specs/coding-panel.md -> "BackupDialog, RestoreDialog").
import { useState } from "react";
import { Modal } from "@/site/Modal";
import { useTranslation } from "@/site/i18n";
import { backupFileName, backupToZip, planRestore, restoreFromZip, type RestorePlan } from "../backup";
import { downloadBlob } from "../file-ops";
import type { FileSource } from "../file-source";
import { Button, ErrorLine } from "./common";

export function BackupDialog({
  source,
  slug,
  robotChanges = 0,
  onPullFirst,
  onClose,
}: {
  source: FileSource;
  slug: string;
  /** App mode: number of files that changed on the robot (offers "Pull first"). */
  robotChanges?: number;
  onPullFirst?: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [includeSystem, setIncludeSystem] = useState(false);
  const [progress, setProgress] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [changes, setChanges] = useState(robotChanges);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const blob = await backupToZip(source, slug, { includeSystem }, (d, n, p) => setProgress(`${d}/${n} ${p}`));
      downloadBlob(backupFileName(slug), blob);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t("xrpcode.coding.backup", "Back up to ZIP")} onClose={onClose}>
      {changes > 0 && onPullFirst && (
        <p className="banner banner-warning mb-2 items-center gap-2">
          {t("xrpcode.coding.backupRobotChanges", "{{n}} files changed on the robot.", { n: changes })}{" "}
          <Button disabled={busy} onClick={() => void onPullFirst().then(() => setChanges(0))}>
            {t("xrpcode.coding.pullFirst", "Pull first")}
          </Button>
        </p>
      )}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={includeSystem} onChange={(e) => setIncludeSystem(e.target.checked)} /> {t("xrpcode.coding.includeSystem", "Include system files (XRPLib)")}
      </label>
      {progress && <p className="mt-2 font-mono text-xs text-muted">{progress}</p>}
      <ErrorLine message={error} />
      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={onClose}>{t("xrpcode.coding.cancel", "Cancel")}</Button>
        <Button primary disabled={busy} onClick={() => void run()}>
          {t("xrpcode.coding.backupNow", "Back up")}
        </Button>
      </div>
    </Modal>
  );
}

export function RestoreDialog({ source, onDone, onClose }: { source: FileSource; onDone: (paths: string[]) => void | Promise<void>; onClose: () => void }) {
  const { t } = useTranslation();
  const [file, setFile] = useState<File | null>(null);
  const [plan, setPlan] = useState<RestorePlan | null>(null);
  const [progress, setProgress] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const choose = async (f: File | null) => {
    setFile(f);
    setPlan(null);
    setError(null);
    if (!f) return;
    try {
      setPlan((await planRestore(source, f)).plan);
    } catch {
      setError(t("xrpcode.coding.notAZip", "This is not a valid backup ZIP."));
    }
  };

  const restore = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const paths = await restoreFromZip(source, file, (d, n, p) => setProgress(`${d}/${n} ${p}`));
      await onDone(paths);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t("xrpcode.coding.restore", "Restore from ZIP")} onClose={onClose}>
      <input className="input" type="file" accept=".zip" data-testid="restore-input" onChange={(e) => void choose(e.target.files?.[0] ?? null)} />
      {plan && (
        <div className="mt-3 rounded-lg border border-line bg-surface-2 p-3 text-sm">
          <p>{t("xrpcode.coding.restoreFiles", "{{n}} files will be restored.", { n: plan.paths.length })}</p>
          <p>{t("xrpcode.coding.restoreOverwrites", "{{n}} files will be overwritten.", { n: plan.overwrites.length })}</p>
          <ul className="mt-1 max-h-40 overflow-auto font-mono text-xs text-muted">
            {plan.paths.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      {progress && <p className="mt-2 font-mono text-xs text-muted">{progress}</p>}
      <ErrorLine message={error} />
      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={onClose}>{t("xrpcode.coding.cancel", "Cancel")}</Button>
        <Button primary disabled={busy || !plan || plan.paths.length === 0} onClick={() => void restore()}>
          {t("xrpcode.coding.restoreNow", "Restore")}
        </Button>
      </div>
    </Modal>
  );
}
