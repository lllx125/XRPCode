import { BookOpen, Bot, Cable, Code, Download, Gamepad2, Lock, Sparkles, Square } from "lucide-react";
import type { ComponentType } from "react";
import { Link, NavLink } from "react-router";
import { useControl } from "@/control/ControlBridge";
import { CupLogoLink } from "./CupLogo";
import { useTranslation } from "./i18n";
import type { CurrentRobot } from "./RobotContext";
import { useMediaQuery } from "./media";
import { PHONE_QUERY, SUBPAGES, robotHref } from "./routes";
import type { SubpageId } from "./routes";
import { ThemeToggle } from "./theme";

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


/**
 * Top bar of the robot page: identity and status on the left, subpage links in the
 * middle (bottom tab bar on phones), gamepad indicator / Stop / theme toggle on the right.
 * `appMode` only decides whether `needsApp` subpages show a lock.
 */
export function TopBar({
  robot,
  appMode = false,
  subpageIds,
  basePath,
  showDownload,
  homeHref,
  agentSidebar,
}: {
  robot: CurrentRobot;
  appMode?: boolean;
  /** Subpages to link (default: all). The robot-page bundle passes only Control and Connection. */
  subpageIds?: SubpageId[];
  /** URL prefix of the links (default `/<slug>`; the robot page uses hash routes with "" ). */
  basePath?: string;
  /** Show the Download link (default: outside app mode and not on phones). */
  showDownload?: boolean;
  /** Absolute home URL when hosted off-origin (e.g. the robot-served Wi-Fi page). */
  homeHref?: string;
  /** Agent sidebar toggle (the shell passes it in app mode on laptops, except on the Agent tab). */
  agentSidebar?: { open: boolean; toggle(): void };
}) {
  const { t } = useTranslation();
  const control = useControl();
  // Phones (portrait or landscape) get the bottom tab bar (issue #68).
  const narrow = useMediaQuery(PHONE_QUERY);
  const canShowDownload = showDownload ?? (!appMode && !narrow);

  const summary = robot.summary;
  const running = !!(robot.session?.running || summary?.running);
  // Status chip: "running" wins over "connected" while a program runs.
  const state = robot.state === "connected" && running ? "running" : robot.state;
  const transport = summary?.connection?.transport ?? robot.session?.transportKind ?? null;
  const name = summary?.name ?? robot.slug;

  const prefix = basePath ?? robotHref(robot.slug);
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

  const logoContent = (
    <>
      <span className="logo">XRPCode</span>
      {/* Byline (issue #79); only on wide screens, the robot name and status need the room. */}
      <span className="hidden text-xs font-medium text-muted lg:inline">{t("xrpcode.byline", "by Cornell Cup Robotics")}</span>
    </>
  );

  return (
    <header className="app-header flex h-14 items-center justify-between gap-3 px-3 sm:px-4">
      <div className="flex min-w-0 items-center gap-3">
        {homeHref ? (
          <a href={homeHref} className="flex shrink-0 items-baseline gap-1.5 text-lg" title={t("xrpcode.topbar.home")}>
            {logoContent}
          </a>
        ) : (
          <Link to="/" className="flex shrink-0 items-baseline gap-1.5 text-lg" title={t("xrpcode.topbar.home")}>
            {logoContent}
          </Link>
        )}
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
        {agentSidebar && (
          <button
            type="button"
            className={"icon-btn " + (agentSidebar.open ? "text-brand" : "")}
            aria-label="Agent sidebar"
            aria-pressed={agentSidebar.open}
            title={agentSidebar.open ? "Hide the agent" : "Show the agent"}
            onClick={agentSidebar.toggle}
          >
            <Sparkles size={18} />
          </button>
        )}
        {canShowDownload && (
          homeHref ? (
            <a href={new URL("download", homeHref).href} className="nav-link" title={t("xrpcode.download.title", "Download the XRPVibe app")}>
              <Download size={16} aria-hidden />
              {!narrow && <span>{t("xrpcode.download.link", "XRPVibe")}</span>}
            </a>
          ) : (
            <Link to="/download" className="nav-link" title={t("xrpcode.download.title", "Download the XRPVibe app")}>
              <Download size={16} aria-hidden />
              {!narrow && <span>{t("xrpcode.download.link", "XRPVibe")}</span>}
            </Link>
          )
        )}
        {homeHref ? (
          <a href={new URL("docs", homeHref).href} className="icon-btn" aria-label={t("xrpcode.home.docs", "Docs")} title={t("xrpcode.home.docs", "Docs")}>
            <BookOpen size={18} aria-hidden />
          </a>
        ) : (
          <Link to="/docs" className="icon-btn" aria-label={t("xrpcode.home.docs", "Docs")} title={t("xrpcode.home.docs", "Docs")}>
            <BookOpen size={18} aria-hidden />
          </Link>
        )}
        <ThemeToggle />
        {/* Cornell Cup Robotics logo: laptops/tablets only, hidden on phones (#144). */}
        {!narrow && <CupLogoLink />}
      </div>
    </header>
  );
}
