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

/** Chip and dot color per connection state (design-system modifiers). */
const STATE_CHIP: Record<string, string> = {
  connected: "chip-success",
  running: "chip-brand",
  connecting: "chip-warning",
  switching: "chip-warning",
  disconnected: "",
};
const STATE_DOT: Record<string, string> = {
  connected: "dot-success",
  running: "dot-brand animate-pulse",
  connecting: "dot-warning animate-pulse",
  switching: "dot-warning animate-pulse",
  disconnected: "",
};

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
          narrow
            ? // Phone bottom tab: icon over label, brand color when active.
              "flex flex-1 flex-col items-center gap-0.5 rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors " +
              (isActive ? "text-brand" : "text-muted hover:text-fg")
            : "nav-link " + (isActive ? "nav-link-active" : "")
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
      <header className="app-header flex h-14 items-center justify-between gap-3 px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-3">
          <Link to="/" className="logo shrink-0 text-lg" title={t("xrpcode.topbar.home")}>
            XRPCode
          </Link>
          <span aria-hidden className="hidden h-5 w-px shrink-0 bg-line sm:block" />
          <span className="min-w-12 truncate text-sm font-semibold">
            {name}
            {summary?.shortId && <span className="ml-1.5 font-mono text-xs font-normal text-muted">{summary.shortId}</span>}
          </span>
          <span className={"chip " + (STATE_CHIP[state] ?? "")} data-testid="status-chip">
            <span aria-hidden className={"dot " + (STATE_DOT[state] ?? "")} />
            {transport && <span>{t(`xrpcode.transport.${transport}`)}</span>}
            <span>{t(`xrpcode.state.${state}`)}</span>
          </span>
        </div>
        {!narrow && <nav className="flex items-center gap-1 rounded-xl border border-line bg-surface-2/60 p-1">{links}</nav>}
        <div className="flex items-center gap-1">
          {control.listening && (
            <span
              className="icon-btn text-brand hover:text-brand"
              data-testid="gamepad-indicator"
              title={control.gamepadName ? t("xrpcode.topbar.gamepad", { name: control.gamepadName }) : t("xrpcode.topbar.keyboard")}
            >
              <Gamepad2 size={18} />
            </span>
          )}
          {running && (
            <button
              className="btn btn-danger btn-sm mr-1"
              // Always reachable, whatever subpage is open.
              onClick={() => void robot.session?.stop()}
            >
              <Square size={14} />
              {t("xrpcode.topbar.stop")}
            </button>
          )}
          <HelpMenu />
          <button className="icon-btn" aria-label={t("xrpcode.topbar.settings")} title={t("xrpcode.topbar.settings")} onClick={() => setSettingsOpen(true)}>
            <Settings size={18} />
          </button>
          <button
            className="icon-btn"
            aria-label={t("xrpcode.topbar.theme")}
            title={t("xrpcode.topbar.theme")}
            onClick={() => setTheme(resolved === "dark" ? "light" : "dark")}
          >
            {resolved === "dark" ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </div>
      </header>
      {narrow && (
        <nav data-testid="bottom-bar" className="fixed inset-x-0 bottom-0 z-30 flex justify-around gap-1 border-t border-line bg-surface/85 px-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] backdrop-blur-xl">
          {links}
        </nav>
      )}
      {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} />}
    </>
  );
}
