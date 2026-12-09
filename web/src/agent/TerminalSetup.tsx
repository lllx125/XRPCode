// "Use your own Codex or Claude Code in a terminal": register the XRPCode MCP server with the CLIs.
import { useCallback, useEffect, useState } from "react";
import type { IntegrationsInfo } from "@xrpcode/core";
import { useTranslation } from "@/site/i18n";
import { agentClient } from "./agent-client";

const NAMES = { codex: "Codex", claude: "Claude Code" } as const;

/** `only` shows a single CLI (used inside ProviderSetup). */
export function TerminalSetup({ only, workspace }: { only?: "codex" | "claude"; workspace?: string }) {
  const { t } = useTranslation();
  const [info, setInfo] = useState<IntegrationsInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    agentClient.integrations().then(setInfo, (e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  const change = async (cli: "codex" | "claude", register: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await agentClient.setIntegration(cli, register);
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const copy = (text: string) => void navigator.clipboard?.writeText(text).catch(() => undefined);

  if (!info) return error ? <p role="alert" className="banner banner-danger">{error}</p> : null;
  const clis = (only ? [only] : (["codex", "claude"] as const)).filter((c): c is "codex" | "claude" => !!c);
  return (
    <section className="space-y-3">
      <h3 className="section-title">{t("xrpcode.agent.terminalTitle", "Use your own Codex or Claude Code in a terminal")}</h3>
      {clis.map((cli) => (
        <div key={cli} className="card space-y-2 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <strong className="text-fg">{NAMES[cli]}</strong>
            <span className="chip text-sm">
              {!info[cli].installed ? t("xrpcode.agent.notInstalled", "not installed") : info[cli].registered ? t("xrpcode.agent.added", "XRPCode added") : t("xrpcode.agent.notAdded", "XRPCode not added")}
            </span>
            {info[cli].installed &&
              (info[cli].registered ? (
                <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => change(cli, false)}>
                  {t("xrpcode.agent.remove", "Remove")}
                </button>
              ) : (
                <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => change(cli, true)}>
                  {t("xrpcode.agent.addTo", "Add XRPCode to {{name}}", { name: NAMES[cli] })}
                </button>
              ))}
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 select-all overflow-x-auto rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 font-mono text-xs text-fg">{info.commands[cli]}</code>
            <button className="btn btn-secondary btn-sm" onClick={() => copy(info.commands[cli])}>
              {t("xrpcode.agent.copy", "Copy")}
            </button>
          </div>
        </div>
      ))}
      <p className="text-sm text-muted">
        {t("xrpcode.agent.terminalNote", "The xrpVibe app must be running while the tools are used. Start the CLI inside the robot's workspace folder")}
        {workspace ? (
          <>
            {" "}
            <code className="rounded bg-surface-2 px-1 font-mono">{workspace}</code>{" "}
            <button className="text-brand underline" onClick={() => copy(workspace)}>
              {t("xrpcode.agent.copyShort", "(copy)")}
            </button>
          </>
        ) : (
          t("xrpcode.agent.defaultFolder", " (~/XRPCode/<robot name>/)")
        )}
        .
      </p>
      {error && <p role="alert" className="banner banner-danger">{error}</p>}
    </section>
  );
}
