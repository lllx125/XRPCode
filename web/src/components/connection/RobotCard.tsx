/**
 * One robot widget: picture, name, model, short id, transport badge, state,
 * "last connected" time for offline robots, an Identify button and optional
 * extra actions (see `specs/connection.md` -> "RobotCard.tsx").
 */
import type { RobotSummary, TransportKind } from "@xrpcode/core";
import { Bluetooth, Bot, Lightbulb, Usb, Wifi, type LucideIcon } from "lucide-react";
import { useContext, useId, useState, type ReactNode } from "react";
import { ThumbnailContext, useConnection } from "@/connection/react";
import { useTranslation } from "@/site/i18n";

/** Small icon shown inside the transport badge. */
const TRANSPORT_ICONS: Record<TransportKind, LucideIcon> = { usb: Usb, bluetooth: Bluetooth, wifi: Wifi };

/** Units used for "last connected ..." from the largest down, with their length in seconds. */
const RELATIVE_UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["week", 7 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
];

/**
 * Formats a past timestamp as a relative time in the given language
 * ("3 days ago", "hace 3 días"). Anything under a minute reads as "now".
 */
export function formatRelativeTime(timestampMs: number, language: string, nowMs: number = Date.now()): string {
  const rtf = new Intl.RelativeTimeFormat(language, { numeric: "auto" });
  const seconds = Math.round((timestampMs - nowMs) / 1000); // negative for the past
  for (const [unit, length] of RELATIVE_UNITS) {
    if (Math.abs(seconds) >= length) return rtf.format(Math.round(seconds / length), unit);
  }
  return rtf.format(0, "second");
}

/** Dot color class for each kind of state shown on the card. */
type Tone = "success" | "brand" | "warning" | "muted";
const DOT_CLASS: Record<Tone, string> = {
  success: "dot dot-success",
  brand: "dot dot-brand",
  warning: "dot dot-warning",
  muted: "dot",
};

export function RobotCard({
  summary,
  onClick,
  controlledElsewhere = false,
  actions,
}: {
  summary: RobotSummary;
  /** Without it (or while the robot is offline) the card is not clickable. */
  onClick?: () => void;
  /** Set by the panel after a refused connection (`RobotBusyError`). */
  controlledElsewhere?: boolean;
  /** Extra buttons at the right end (used by the panel's "My robots" section). */
  actions?: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const thumbnailFor = useContext(ThumbnailContext);
  const thumbnail = summary.id ? thumbnailFor(summary.id) : null;
  const { sessionFor } = useConnection();
  const [identifying, setIdentifying] = useState(false);
  const identifyHintId = useId();

  const offline = !Object.values(summary.transports).some((x) => x?.available);
  const connected = summary.connection?.state === "connected";
  const unidentified = summary.id === null;
  const clickable = onClick !== undefined && !offline;

  // Name: the robot's own, else a placeholder ("XRP on USB" for a port not identified yet).
  const name =
    summary.name ?? (unidentified && summary.transports.usb ? t("xrpcode.connection.unknownUsb", "XRP on USB") : "XRP");

  // "last connected 3 days ago via Wi-Fi" for an offline remembered robot (#117).
  const methodName =
    summary.lastTransport === "usb"
      ? t("xrpcode.transport.usb", "USB")
      : summary.lastTransport === "bluetooth"
        ? t("xrpcode.transport.bluetooth", "Bluetooth")
        : summary.lastTransport === "wifi"
          ? t("xrpcode.transport.wifi", "Wi-Fi")
          : null;
  const relTime =
    offline && summary.lastSeen !== null
      ? formatRelativeTime(summary.lastSeen, i18n.resolvedLanguage ?? i18n.language ?? "en")
      : null;
  const lastSeen = relTime
    ? methodName
      ? t("xrpcode.connection.lastConnectedVia", "last connected {{time}} via {{method}}", {
          time: relTime,
          method: methodName,
        })
      : t("xrpcode.connection.lastConnected", "last connected {{time}}", { time: relTime })
    : null;

  // State text and the color of the dot in front of it. The first match wins.
  // Offline remembered robots omit "offline" and show only "last connected ...".
  let state: { text: string; tone: Tone; pulse?: boolean } | null = null;
  if (controlledElsewhere) state = { text: t("xrpcode.connection.stateElsewhere", "controlled elsewhere"), tone: "warning" };
  else if (offline) state = { text: lastSeen ?? t("xrpcode.connection.stateOffline", "offline"), tone: "muted" };
  else if (unidentified)
    state = summary.checking
      ? { text: t("xrpcode.connection.stateChecking", "checking robot…"), tone: "brand", pulse: true }
      : summary.portBusy
        ? { text: t("xrpcode.connection.statePortBusy", "in use by another tab or program"), tone: "warning" }
        : summary.running
          ? { text: t("xrpcode.connection.stateRunningProgram", "running a program"), tone: "brand" }
          : { text: t("xrpcode.connection.clickToConnect", "click to connect"), tone: "muted" };
  else if (summary.running) state = { text: t("xrpcode.connection.stateRunning", "running"), tone: "brand" };
  else if (connected) state = { text: t("xrpcode.connection.stateConnected", "connected"), tone: "success" };

  const badge = summary.connection?.transport ?? summary.best;
  const BadgeIcon = badge ? TRANSPORT_ICONS[badge] : null;
  const session = connected && summary.id ? sessionFor(summary.id) : null;

  // The picture, name and status lines; wrapped in a button only when the card is clickable.
  const body = (
    <>
      {thumbnail ? (
        <img src={thumbnail} alt="" className="size-12 shrink-0 rounded-xl object-cover" />
      ) : (
        // Placeholder tile: brand gradient with a robot glyph (plain grey when offline).
        <div
          aria-hidden
          className={
            "flex size-12 shrink-0 items-center justify-center rounded-xl shadow-sm " +
            (offline ? "bg-surface-2 text-muted" : "bg-gradient-to-br from-brand to-brand-2 text-brand-fg")
          }
        >
          <Bot className="size-6" />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate font-semibold">{name}</div>
        {!offline && (summary.model || summary.shortId) && (
          <div className="truncate text-xs text-muted">
            {summary.model}
            {summary.model && summary.shortId && " · "}
            {summary.shortId && <span className="font-mono">{summary.shortId}</span>}
          </div>
        )}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
          {badge && BadgeIcon && (
            <span className="chip px-2">
              <BadgeIcon aria-hidden className="size-3" />
              {t(`xrpcode.transport.${badge}`, badge)}
            </span>
          )}
          {state && (
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className={DOT_CLASS[state.tone] + (state.pulse ? " animate-pulse" : "")} />
              {controlledElsewhere && lastSeen ? `${state.text} · ${lastSeen}` : state.text}
            </span>
          )}
        </div>
      </div>
    </>
  );

  return (
    <div className={"card flex min-w-0 flex-wrap items-center gap-3 p-3 " + (clickable ? "card-interactive" : "")}>
      {clickable ? (
        <button
          className="flex min-w-[13rem] flex-1 cursor-pointer items-center gap-3 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-brand"
          onClick={onClick}
        >
          {body}
        </button>
      ) : (
        // Not clickable: offline robots are dimmed (only the content, not the actions).
        <div className={"flex min-w-[13rem] flex-1 items-center gap-3 " + (offline ? "opacity-70" : "")}>{body}</div>
      )}
      {session && (
        <div className="group relative shrink-0">
          <button
            className="btn btn-ghost btn-sm"
            aria-describedby={identifyHintId}
            disabled={identifying}
            onClick={async () => {
              setIdentifying(true);
              try {
                await session.identify();
              } catch {
                /* the robot may be busy; nothing to show */
              } finally {
                setIdentifying(false);
              }
            }}
          >
            <Lightbulb aria-hidden className="size-3.5" />
            {t("xrpcode.connection.identify", "Identify")}
          </button>
          <span
            id={identifyHintId}
            role="tooltip"
            className="pointer-events-none absolute right-0 top-full z-10 mt-1 hidden w-56 rounded-md bg-black/80 px-2 py-1 text-xs text-white shadow group-hover:block group-focus-within:block"
          >
            {t("xrpcode.connection.identifyHint", "Blinks the robot's LED for 3 seconds so you can find it.")}
          </span>
        </div>
      )}
      {/* Actions sit at the right; on a narrow card they wrap under the robot info. */}
      {actions && <div className="ml-auto flex shrink-0 items-center gap-1">{actions}</div>}
    </div>
  );
}
