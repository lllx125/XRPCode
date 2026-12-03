/**
 * One robot widget: picture, name, model, short id, transport badge, state and
 * an Identify button (see `specs/connection.md` -> "RobotCard.tsx").
 */
import type { RobotSummary } from "@xrpcode/core";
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
    <div className={"flex items-center gap-3 rounded-lg border p-3 " + (offline ? "opacity-50" : "")}>
      <button className="flex flex-1 items-center gap-3 text-left" onClick={onClick} disabled={offline}>
        {thumbnail ? (
          <img src={thumbnail} alt="" className="h-12 w-12 rounded object-cover" />
        ) : (
          <div aria-hidden className="flex h-12 w-12 items-center justify-center rounded bg-neutral-200 font-bold dark:bg-neutral-700">
            XRP
          </div>
        )}
        <div>
          <div className="font-medium">{summary.name ?? "XRP"}</div>
          <div className="text-xs opacity-70">
            {[summary.model, summary.shortId].filter(Boolean).join(" · ")}
          </div>
          <div className="text-xs">
            {badge && <span className="mr-2 rounded bg-neutral-200 px-1 dark:bg-neutral-700">{badge}</span>}
            {state}
          </div>
        </div>
      </button>
      {session && (
        <button
          className="rounded border px-2 py-1 text-sm"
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
