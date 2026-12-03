// Drivers installer dialog (specs/coding-panel.md -> "DriversDialog"); port of XRPWeb
// `driver-installs.tsx`. Needs a connected robot.
import { useEffect, useState } from "react";
import type { RobotSession } from "@xrpcode/core";
import { Modal } from "@/site/Modal";
import { useTranslation } from "@/site/i18n";
import { installDriver, installedDrivers, loadCatalog, type Driver } from "../drivers";
import { Button, ErrorLine } from "./common";

export function DriversDialog({ session, onInstalled, onClose }: { session: RobotSession | null; onInstalled?: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [catalog, setCatalog] = useState<Driver[]>([]);
  const [installed, setInstalled] = useState<Set<string>>(new Set());
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!session) return;
    let alive = true;
    Promise.all([loadCatalog(), installedDrivers(session)])
      .then(([c, i]) => alive && (setCatalog(c), setInstalled(i)))
      .catch((e) => alive && setError(String(e.message ?? e)));
    return () => {
      alive = false;
    };
  }, [session]);

  if (!session) {
    return (
      <Modal title={t("xrpcode.coding.drivers", "Drivers")} onClose={onClose}>
        <p className="text-sm">{t("xrpcode.coding.driversLogin", "Connect to a robot to install drivers.")}</p>
      </Modal>
    );
  }

  const install = async () => {
    setBusy(true);
    setError(null);
    setProgress([]);
    try {
      const done = new Set(installed);
      for (const d of catalog.filter((x) => checked.has(x.name))) {
        await installDriver(session, d.url, done, (m) => setProgress((p) => [...p, m]));
        done.add(d.name);
      }
      setInstalled(done);
      setChecked(new Set());
      onInstalled?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t("xrpcode.coding.drivers", "Drivers")} onClose={onClose}>
      <ul className="max-h-72 overflow-auto text-sm">
        {catalog.map((d) => (
          <li key={d.name} className="flex items-center gap-2 py-0.5">
            <input
              type="checkbox"
              aria-label={d.friendlyName}
              checked={checked.has(d.name)}
              disabled={busy}
              onChange={(e) => setChecked((c) => new Set(e.target.checked ? [...c, d.name] : [...c].filter((n) => n !== d.name)))}
            />
            <span className="flex-1">
              {d.friendlyName} <span className="text-neutral-500">({d.manufacturer}, v{d.version})</span>
            </span>
            <a href={d.docUrl} target="_blank" rel="noreferrer" className="text-blue-600 underline">
              {t("xrpcode.coding.docs", "Docs")}
            </a>
            <span>{installed.has(d.name) ? t("xrpcode.coding.installed", "Installed") : ""}</span>
          </li>
        ))}
      </ul>
      {progress.length > 0 && <p className="mt-2 text-xs">{progress[progress.length - 1]}</p>}
      <ErrorLine message={error} />
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={onClose}>{t("xrpcode.coding.close", "Close")}</Button>
        <Button primary disabled={busy || checked.size === 0} onClick={() => void install()}>
          {t("xrpcode.coding.install", "Install")}
        </Button>
      </div>
    </Modal>
  );
}
