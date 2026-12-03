/**
 * One robot widget: picture, name, model, short id, transport badge, state and
 * an Identify button (see `specs/connection.md` -> "RobotCard.tsx").
 */
import type { RobotSummary } from "@xrpcode/core";
import { Bot } from "lucide-react";
import { useContext, useState } from "react";
import { ThumbnailContext, useConnection } from "@/connection/react";
import { useTranslation } from "@/site/i18n";

export function RobotCard({
  summary,
  onClick,
  controlledElsewhere = false,
}: {
  summary: RobotSummary;
  onClick: () => void;
  /** Set by the panel after a refused connection (`RobotBusyError`). */
  controlledElsewhere?: boolean;
}) {
  const { t } = useTranslation();
  const thumbnail = useContext(ThumbnailContext)(summary.id ?? "");
  const { sessionFor } = useConnection();
  const [identifying, setIdentifying] = useState(false);

  const offline = !Object.values(summary.transports).some((x) => x?.available);
  const connected = summary.connection?.state === "connected";
  const state = controlledElsewhere
    ? t("xrpcode.connection.stateElsewhere", "controlled elsewhere")
    : offline
      ? t("xrpcode.connection.stateOffline", "offline")
      : summary.running
        ? t("xrpcode.connection.stateRunning", "running")
        : connected
          ? t("xrpcode.connection.stateConnected", "connected")
          : "";
  const badge = summary.connection?.transport ?? summary.best;
  const session = connected && summary.id ? sessionFor(summary.id) : null;

  return (
    <div className={"card card-interactive flex items-center gap-3 p-3 " + (offline ? "opacity-60" : "")}>
      <button className="flex min-w-0 flex-1 items-center gap-4 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-brand disabled:cursor-not-allowed" onClick={onClick} disabled={offline}>
        {thumbnail ? (
          <img src={thumbnail} alt="" className="size-14 shrink-0 rounded-xl object-cover" />
        ) : (
          // Placeholder tile: brand gradient with a robot glyph.
          <div aria-hidden className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand to-brand-2 text-brand-fg shadow-sm">
            <Bot className="size-7" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{summary.name ?? "XRP"}</div>
          <div className="truncate text-xs text-muted">
            {[summary.model, summary.shortId].filter(Boolean).join(" · ")}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
            {badge && <span className="chip">{badge}</span>}
            {state}
          </div>
        </div>
      </button>
      {session && (
        <button
          className="btn btn-secondary btn-sm shrink-0"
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
          {t("xrpcode.connection.identify", "Identify")}
        </button>
      )}
    </div>
  );
}
