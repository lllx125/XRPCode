// Sign-in / setup card shown when the selected provider is not ready.
import { useState } from "react";
import type { ProviderInfo } from "@xrpcode/core";
import { useTranslation } from "@/site/i18n";
import { StepBadge } from "./StepBadge";
import { agentClient } from "./agent-client";
import { TerminalSetup } from "./TerminalSetup";

const CODEX_INSTALL = "npm install -g @openai/codex";

export function ProviderSetup({ provider, onChanged }: { provider: ProviderInfo; onChanged(): void }) {
  const { t } = useTranslation();
  const [apiKey, setApiKey] = useState("");
  const [useKey, setUseKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);

  /** Runs an action, showing its error message. */
  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const button = "btn btn-secondary";
  const primary = "btn btn-primary";
  /** Onboarding card with a numbered step badge. */
  const card = "card mx-auto my-8 max-w-xl space-y-4 p-6 [&_p]:text-muted";

  if (provider.id === "codex") {
    if (!provider.installed) {
      return (
        <div className={card}>
          <h2 className="flex items-center gap-3 text-lg font-semibold text-fg">
            <StepBadge n={1} />{t("xrpcode.agent.installCodex", "Install Codex")}</h2>
          <p>{t("xrpcode.agent.codexMissing", "Codex is not installed on this computer. Run this command in a terminal, then check again.")}</p>
          <code className="block select-all rounded-lg border border-line bg-surface-2 p-3 font-mono text-sm text-fg">{CODEX_INSTALL}</code>
          <p>
            <a className="text-brand underline underline-offset-2" href="https://developers.openai.com/codex/cli" target="_blank" rel="noreferrer">
              {t("xrpcode.agent.codexDocs", "Codex documentation")}
            </a>
          </p>
          <button className={button} disabled={busy} onClick={() => act(async () => onChanged())}>
            {t("xrpcode.agent.checkAgain", "Check again")}
          </button>
        </div>
      );
    }
    return (
      <div className={card}>
        <h2 className="flex items-center gap-3 text-lg font-semibold text-fg">
            <StepBadge n={1} />{t("xrpcode.agent.signInCodex", "Sign in to Codex")}</h2>
        {waiting && <p>{t("xrpcode.agent.finishSignIn", "Finish signing in in your browser, then come back here.")}</p>}
        <div className="flex flex-wrap gap-2">
          <button
            className={primary}
            disabled={busy}
            onClick={() =>
              act(async () => {
                await agentClient.codexLogin();
                setWaiting(true);
                onChanged();
              })
            }
          >
            {t("xrpcode.agent.signInChatgpt", "Sign in with ChatGPT")}
          </button>
          <button className={button} onClick={() => setUseKey(!useKey)}>
            {t("xrpcode.agent.useKey", "Use an API key instead")}
          </button>
          {waiting && (
            <button className={button} onClick={onChanged}>
              {t("xrpcode.agent.checkAgain", "Check again")}
            </button>
          )}
        </div>
        {useKey && (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void act(async () => {
                await agentClient.codexLogin(apiKey.trim());
                setApiKey("");
                onChanged();
              });
            }}
          >
            <input type="password" aria-label={t("xrpcode.agent.openaiKey", "OpenAI API key")} className="input flex-1" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
            <button className={primary} disabled={busy || !apiKey.trim()}>
              {t("xrpcode.agent.save", "Save")}
            </button>
          </form>
        )}
        {error && <p role="alert" className="banner banner-danger">{error}</p>}
      </div>
    );
  }

  return (
    <div className={card}>
      <h2 className="flex items-center gap-3 text-lg font-semibold text-fg">
            <StepBadge n={1} />{t("xrpcode.agent.addAnthropic", "Add your Anthropic API key")}</h2>
      <p>
        {t(
          "xrpcode.agent.claudeNeedsKey",
          "The Claude chat needs an Anthropic API key. Anthropic bills the key's owner for what you use. If you have Claude Pro or Max, you can use your own Claude Code in a terminal instead (see the bottom of this page).",
        )}
      </p>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            await agentClient.saveClaudeKey(apiKey.trim());
            setApiKey("");
            onChanged();
          });
        }}
      >
        <input type="password" aria-label={t("xrpcode.agent.anthropicKey", "Anthropic API key")} className="input flex-1" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
        <button className={primary} disabled={busy || !apiKey.trim()}>
          {t("xrpcode.agent.save", "Save")}
        </button>
      </form>
      {error && <p role="alert" className="banner banner-danger">{error}</p>}
      <TerminalSetup only="claude" />
    </div>
  );
}
