import type { RobotSummary } from "@xrpcode/core";
import { formatSlug } from "@xrpcode/core";
import { useLocation, useNavigate } from "react-router";
import { RobotCard } from "@/components/connection/RobotCard";
import { useTranslation } from "./i18n";
import { DEFAULT_SUBPAGE, subpageHref, type SubpageId } from "./routes";

/** Shown when several robots match the URL: one card per robot, newest first. */
export function RobotPicker({ robots }: { robots: RobotSummary[] }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  // Keep the subpage the visitor asked for (`/robot/alice/twin` -> `/robot/alice-0c85e/twin`).
  // Path segments: ["", "robot", slug, subpage].
  const subpage = (location.pathname.split("/")[3] || DEFAULT_SUBPAGE) as SubpageId;

  const sorted = [...robots].sort((a, b) => (b.lastSeen ?? 0) - (a.lastSeen ?? 0));

  return (
    <div className="mx-auto max-w-3xl p-6">
      <h1 className="mb-5 text-2xl font-semibold tracking-tight text-fg">{t("xrpcode.robot.pickerTitle")}</h1>
      {/* RobotCard is styled as .card .card-interactive by the connection module */}
      <div className="grid gap-4 sm:grid-cols-2">
        {sorted.map((r, i) => (
          <RobotCard
            key={r.id ?? i}
            summary={r}
            onClick={() => {
              if (r.name && r.shortId) {
                navigate(subpageHref(formatSlug(r.name, r.shortId), subpage), { replace: true });
              }
            }}
          />
        ))}
      </div>
    </div>
  );
}
