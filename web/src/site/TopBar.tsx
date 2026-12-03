import { Bot, Cable, Code, Gamepad2, Lock, Moon, Settings, Sparkles, Square, Sun } from "lucide-react";
import type { ComponentType } from "react";
import { useEffect, useState } from "react";
import { Link, NavLink } from "react-router";
import { useControl } from "@/control/ControlBridge";
import { HelpMenu } from "./HelpMenu";
import { useTranslation } from "./i18n";
import type { CurrentRobot } from "./RobotContext";
import { SUBPAGES } from "./routes";
import type { SubpageId } from "./routes";
import { SettingsDialog } from "./SettingsDialog";
import { useTheme } from "./theme";

const ICONS: Record<string, ComponentType<{ size?: number }>> = { Code, Gamepad2, Bot, Sparkles, Cable };

/** True below 640 px width: the subpage links then move to a bottom tab bar. */
function useIsNarrow(): boolean {
  const query = "(max-width: 639px)";
  const [narrow, setNarrow] = useState(() => !!window.matchMedia?.(query).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const onChange = () => setNarrow(mq.matches);
    onChange();
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);
  return narrow;
}

/**
 * Top bar of the robot page: identity and status on the left, subpage links in the
 * middle (bottom tab bar on phones), Stop / gamepad / Help / Settings / theme on the right.
 * `appMode` only decides whether `needsApp` subpages show a lock.
 */
export function TopBar({
  robot,
  appMode = false,
  subpageIds,
  basePath,
}: {
  robot: CurrentRobot;
  appMode?: boolean;
  /** Subpages to link (default: all). The robot-page bundle passes only Control and Connection. */
  subpageIds?: SubpageId[];
  /** URL prefix of the links (default `/<slug>`; the robot page uses hash routes with "" ). */
  basePath?: string;
}) {
  const { t } = useTranslation();
  const { resolved, setTheme } = useTheme();
  const control = useControl();
  const narrow = useIsNarrow();
  const [settingsOpen, setSettingsOpen] = useState(false);

  const summary = robot.summary;
  const running = !!(robot.session?.running || summary?.running);
  // Status chip: "running" wins over "connected" while a program runs.
  const state = robot.state === "connected" && running ? "running" : robot.state;
  const transport = summary?.connection?.transport ?? robot.session?.transportKind ?? null;
  const name = summary?.name ?? robot.slug;

  const prefix = basePath ?? "/" + robot.slug;
  const links = SUBPAGES.filter((s) => !subpageIds || subpageIds.includes(s.id)).map((s) => {
    const Icon = ICONS[s.icon] ?? Code;
    const locked = s.needsApp && !appMode;
    return (
      <NavLink
        key={s.id}
        to={`${prefix}/${s.id}`}
        title={locked ? t("xrpcode.nav.needsApp") : undefined}
        className={({ isActive }) =>
          "flex items-center gap-1 rounded px-2 py-1 " +
          (narrow ? "flex-col text-xs " : "") +
          (isActive ? "bg-blue-600 text-white" : "hover:bg-neutral-100 dark:hover:bg-neutral-800")
        }
      >
        <Icon size={narrow ? 22 : 16} />
        <span>{t(`xrpcode.nav.${s.id}`)}</span>
        {locked && <Lock size={12} aria-label={t("xrpcode.nav.needsApp")} data-testid={`lock-${s.id}`} />}
      </NavLink>
    );
  });

  return (
    <>
      <header className="flex items-center justify-between gap-2 border-b px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Link to="/" className="font-bold" title={t("xrpcode.topbar.home")}>
            XRPCode
          </Link>
          <span className="truncate">
            {name}
            {summary?.shortId && <span className="ml-1 text-xs opacity-60">{summary.shortId}</span>}
          </span>
          <span className="flex items-center gap-1 rounded-full border px-2 text-xs" data-testid="status-chip">
            {transport && <span>{t(`xrpcode.transport.${transport}`)}</span>}
            <span>{t(`xrpcode.state.${state}`)}</span>
          </span>
        </div>
        {!narrow && <nav className="flex items-center gap-1">{links}</nav>}
        <div className="flex items-center gap-3">
          {control.listening && (
            <span
              data-testid="gamepad-indicator"
              title={control.gamepadName ? t("xrpcode.topbar.gamepad", { name: control.gamepadName }) : t("xrpcode.topbar.keyboard")}
            >
              <Gamepad2 size={20} />
            </span>
          )}
          {running && (
            <button
              className="flex items-center gap-1 rounded bg-red-600 px-2 py-1 text-white"
              // Always reachable, whatever subpage is open.
              onClick={() => void robot.session?.stop()}
            >
              <Square size={14} />
              {t("xrpcode.topbar.stop")}
            </button>
          )}
          <HelpMenu />
          <button aria-label={t("xrpcode.topbar.settings")} title={t("xrpcode.topbar.settings")} onClick={() => setSettingsOpen(true)}>
            <Settings size={20} />
          </button>
          <button
            aria-label={t("xrpcode.topbar.theme")}
            title={t("xrpcode.topbar.theme")}
            onClick={() => setTheme(resolved === "dark" ? "light" : "dark")}
          >
            {resolved === "dark" ? <Sun size={20} /> : <Moon size={20} />}
          </button>
        </div>
      </header>
      {narrow && (
        <nav data-testid="bottom-bar" className="fixed inset-x-0 bottom-0 z-30 flex justify-around border-t bg-white py-1 dark:bg-neutral-950">
          {links}
        </nav>
      )}
      {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} />}
    </>
  );
}
