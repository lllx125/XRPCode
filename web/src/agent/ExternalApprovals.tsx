// Asks the user before an agent outside the website changes or moves the robot (#180).
import { Bot } from "lucide-react";
import type { ExternalApproval } from "@xrpcode/core";
import { useState } from "react";
import { useTranslation } from "@/site/i18n";
import { agentClient } from "./agent-client";

/** One banner per waiting action; the app takes it away once it is answered or withdrawn. */
export function ExternalApprovals({ pending }: { pending: ExternalApproval[] }) {
  return pending.map((approval) => <ApprovalBanner key={approval.requestId} approval={approval} />);
}

function ApprovalBanner({ approval }: { approval: ExternalApproval }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const answer = async (decision: "accept" | "decline") => {
    setBusy(true);
    setError(null);
    try {
      await agentClient.resolve(approval.requestId, decision);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div role="alertdialog" aria-label={approval.summary} className="banner banner-warning space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Bot aria-hidden className="size-4 shrink-0" />
        <span>
          {t("xrpcode.agent.externalAsks", "{agent} wants to:").replace("{agent}", approval.agent)} <strong>{approval.summary}</strong>
        </span>
        {error && <span className="text-danger">{error}</span>}
        <div className="ml-auto flex gap-2">
          <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void answer("decline")}>
            {t("xrpcode.agent.decline", "Decline")}
          </button>
          <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => void answer("accept")}>
            {t("xrpcode.agent.allow", "Allow")}
          </button>
        </div>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer">{t("xrpcode.agent.details", "Details")}</summary>
        <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap font-mono text-xs">{approval.detail}</pre>
      </details>
    </div>
  );
}
