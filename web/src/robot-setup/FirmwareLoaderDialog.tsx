// Firmware loader: pick a board, then a project (MicroPython, WPILib, AgXRP, ...) and run the
// install wizard (port of XRPWeb `firmware-loaderdlg.tsx`; specs/robot-setup.md ->
// "FirmwareLoaderDialog"). Data-driven from `firmware-loader/index.json` and
// `boards/<board>.json`; `autoInstallBoardId` skips the pickers and installs that board's
// own MicroPython project (used by the update prompt).
import { useEffect, useState } from "react";
import type { RobotSession } from "@xrpcode/core";
import { useTranslation } from "@/site/i18n";
import { FirmwareWizard } from "./FirmwareWizard";
import {
  firmwareLoaderUrl,
  isInstallable,
  parseProjectDoc,
  resolveFirmwareLoaderPublicPath,
  resolveInstall,
  type ResolvedInstall,
} from "./firmware-loader";
import { Btn, ErrorBanner } from "./ui";

/** One tile: a board (index.json) or a project (boards/<id>.json). */
interface Entry {
  id: string;
  name: string;
  description: string;
  image: string;
  nextLevel?: string;
}
interface Level {
  title: string;
  description?: string;
  boards: Entry[];
  projects: Entry[];
}

export interface FirmwareLoaderDialogProps {
  onClose: () => void;
  /** Install this board's canonical MicroPython project without the pickers. */
  autoInstallBoardId?: string;
  /** Library files only (MicroPython already current). */
  skipUf2?: boolean;
  session?: RobotSession | null;
  robotId?: string | null;
}

/** Board id from a manifest path (`boards/xrp-2350.json` or `boards/xrp-2350/x/project.json`). */
export function boardIdFromPath(p: string): string | null {
  return p.match(/^boards\/([^/.]+)\.json$/)?.[1] ?? p.match(/^boards\/([^/]+)\/[^/]+\/project\.json$/)?.[1] ?? null;
}

/** Project directory (trailing slash) of `boards/<id>/<project>/project.json`. */
export function projectBaseDirFromPath(p: string): string | null {
  return p.match(/^(boards\/[^/]+\/[^/]+\/)project\.json$/)?.[1] ?? null;
}

async function loadLevel(path: string): Promise<Level> {
  const res = await fetch(firmwareLoaderUrl(path));
  if (!res.ok) throw new Error(`${path}: ${res.status} ${res.statusText}`);
  const o = (await res.json()) as Partial<Level>;
  if (typeof o.title !== "string") throw new Error(`${path}: missing title`);
  return { title: o.title, description: o.description, boards: o.boards ?? [], projects: o.projects ?? [] };
}

export function FirmwareLoaderDialog({ onClose, autoInstallBoardId, skipUf2, session, robotId }: FirmwareLoaderDialogProps) {
  const { t } = useTranslation();
  const [stack, setStack] = useState<string[]>(["index.json"]);
  const [level, setLevel] = useState<Level | null>(null);
  const [install, setInstall] = useState<ResolvedInstall | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);

  /** Reads a project.json and resolves it to install instructions (or reports "not available"). */
  async function openProject(path: string, fallbackName: string, boardId: string | null): Promise<void> {
    setBusy(true);
    setError(null);
    setUnavailable(null);
    try {
      const res = await fetch(firmwareLoaderUrl(path));
      if (!res.ok) throw new Error(`${path}: ${res.status} ${res.statusText}`);
      const doc = parseProjectDoc(await res.json());
      if (!isInstallable(doc) && !skipUf2) {
        setUnavailable(doc.title || fallbackName);
        return;
      }
      const dir = projectBaseDirFromPath(path);
      if (!boardId || !dir) throw new Error(`Could not resolve install context from ${path}`);
      setInstall(await resolveInstall(boardId, dir, doc));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (autoInstallBoardId) {
      void openProject(`boards/${autoInstallBoardId}/micropython/project.json`, autoInstallBoardId, autoInstallBoardId);
      return;
    }
    let cancelled = false;
    setBusy(true);
    loadLevel(stack[stack.length - 1])
      .then((l) => !cancelled && (setLevel(l), setError(null)))
      .catch((e) => !cancelled && (setLevel(null), setError(e instanceof Error ? e.message : String(e))))
      .finally(() => !cancelled && setBusy(false));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoInstallBoardId, stack]);

  const back = () => {
    if (unavailable) setUnavailable(null);
    else if (stack.length <= 1) onClose();
    else setStack((s) => s.slice(0, -1));
  };

  const pick = (e: Entry, isProject: boolean) => {
    if (!e.nextLevel) return;
    if (isProject) void openProject(e.nextLevel, e.name, boardIdFromPath(stack[stack.length - 1]));
    else setStack((s) => [...s, e.nextLevel!]);
  };

  const tiles = (entries: Entry[], isProject: boolean) => (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {entries.map((e) => (
        <button
          key={e.id}
          type="button"
          onClick={() => pick(e, isProject)}
          className="flex flex-col overflow-hidden rounded-lg border border-neutral-300 text-left hover:border-blue-500 dark:border-neutral-600"
        >
          <img src={resolveFirmwareLoaderPublicPath(e.image)} alt="" className="h-40 w-full object-contain p-2" />
          <span className="px-3 font-semibold">{e.name}</span>
          <span className="px-3 pb-3 text-sm text-neutral-600 dark:text-neutral-400">{e.description}</span>
        </button>
      ))}
    </div>
  );

  return (
    <div role="dialog" aria-modal="true" aria-label={t("firmwareLoader")} className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-white text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
      <header className="flex items-center justify-between gap-4 border-b border-neutral-300 px-4 py-2 dark:border-neutral-700">
        <h1 className="text-lg font-semibold">{install ? t("firmwareWizardTitle") : (level?.title ?? t("firmwareLoader"))}</h1>
        <Btn onClick={onClose} aria-label={t("firmwareLoaderClose")}>
          {t("firmwareLoaderClose")}
        </Btn>
      </header>
      <main className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
        {error && <ErrorBanner>{t("firmwareLoaderLoadError")} {error}</ErrorBanner>}
        {busy && !install && <p>{t("firmwareLoaderLoading")}</p>}
        {unavailable && <p>{t("firmwareLoaderProjectUnavailable", { name: unavailable })}</p>}
        {install ? (
          <FirmwareWizard
            boardId={install.boardId}
            uf2Url={install.uf2Url}
            libraryEntries={install.libraryEntries}
            xrplibVersion={install.xrplibVersion}
            session={session}
            robotId={robotId}
            skipUf2={skipUf2}
            onCancel={() => (autoInstallBoardId ? onClose() : setInstall(null))}
            onComplete={onClose}
          />
        ) : (
          level &&
          !unavailable && (
            <>
              {level.description && <p className="text-sm">{level.description}</p>}
              {level.boards.length > 0 && tiles(level.boards, false)}
              {level.projects.length > 0 && (
                <>
                  <h2 className="font-semibold">{t("firmwareLoaderProjectsHeading")}</h2>
                  {tiles(level.projects, true)}
                </>
              )}
              {level.boards.length === 0 && level.projects.length === 0 && <p>{t("firmwareLoaderNoOptions")}</p>}
            </>
          )
        )}
        {!install && <div><Btn onClick={back}>{t("firmwareLoaderBack")}</Btn></div>}
      </main>
    </div>
  );
}
