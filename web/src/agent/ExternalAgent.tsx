// "Use in Claude Code / Codex / Antigravity" (#180): one click adds XRPCode's robot tools to the
// user's own agent, which then works in its terminal or app instead of on the Agent page.
import { Loader2 } from "lucide-react";
import type { ProviderId } from "@xrpcode/core";
import { useEffect, useState } from "react";
import { useTranslation } from "@/site/i18n";
import { agentClient } from "./agent-client";

export function ExternalAgent({ id, name }: { id: ProviderId; name: string }) {
  const { t } = useTranslation();
  /** `null` while the app is still asking the agent. */
  const [registered, setRegistered] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let shown = true;
    agentClient.external(id).then(
      (r) => shown && setRegistered(r.registered),
      (e: Error) => {
        if (!shown) return;
        setError(e.message);
        setRegistered(false);
      },
    );
    return () => {
      shown = false;
    };
  }, [id]);

  const change = async (on: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await agentClient.setExternal(id, on);
      setRegistered(on);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const title =
    id === "claude"
      ? t("xrpcode.agent.externalClaude", "Use Claude Code with your subscription")
      : t("xrpcode.agent.externalTitle", "Use in the {name} app or terminal").replace("{name}", name);
  return (
    <section aria-label={title} className="space-y-2 border-t border-line pt-4">
      <h4 className="text-sm font-semibold text-fg">{title}</h4>
      <p className="text-sm text-muted">
        {t(
          "xrpcode.agent.externalHint",
          "Adds the robot tools to {name} on this computer. You then chat in {name}, not on this page. Keep the robot's page open: it asks you before {name} changes or moves the robot.",
        ).replaceAll("{name}", name)}
      </p>
      {registered === null ? (
        <Loader2 aria-label={t("xrpcode.agent.checking", "Checking…")} className="animate-spin text-muted" size={16} />
      ) : (
        <div className="flex items-center gap-3">
          {registered && <span className="chip chip-success">{t("xrpcode.agent.externalAdded", "Added")}</span>}
          <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void change(!registered)}>
            {busy && <Loader2 aria-hidden className="animate-spin" size={14} />}
            {registered ? t("xrpcode.agent.externalRemove", "Remove") : t("xrpcode.agent.externalAdd", "Add to {name}").replace("{name}", name)}
          </button>
        </div>
      )}
      {registered && <p className="text-sm text-muted">{t("xrpcode.agent.externalRestart", "Start a new {name} session to use the tools.").replace("{name}", name)}</p>}
      {error && <p role="alert" className="banner banner-danger">{error}</p>}
    </section>
  );
}
