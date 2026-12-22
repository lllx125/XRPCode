// "Connect an AI agent": provider cards and a one-click stepper (install, sign in, ready).
// Modeled on WALI's account panel: the page polls the app, so there is no "Check again".
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Loader2, Copy, Check, ExternalLink } from "lucide-react";
import type { LoginStart, ProviderId, ProviderInfo } from "@xrpcode/core";
import { useTranslation } from "@/site/i18n";
import { ExternalAgent } from "./ExternalAgent";
import { StepBadge } from "./StepBadge";
import { ProviderLogo } from "./logos";
import { agentClient } from "./agent-client";
import { readLastProvider, writeLastProvider } from "./last-chat";

const ORDER: ProviderId[] = ["codex", "claude", "antigravity"];
const NAMES: Record<ProviderId, string> = { codex: "Codex", claude: "Claude", antigravity: "Antigravity" };
/** Where to install a CLI by hand when the app cannot (e.g. Linux). */
const MANUAL_INSTALL: Record<ProviderId, string> = {
  codex: "https://developers.openai.com/codex",
  claude: "https://docs.anthropic.com/en/docs/claude-code/setup",
  antigravity: "https://antigravity.google",
};
const isReady = (p: ProviderInfo) => p.installed && !p.needsUpdate && p.signedIn;

/** One row of the vertical stepper. */
function Step({ n, title, done, current, children }: { n: number; title: string; done: boolean; current: boolean; children?: ReactNode }) {
  return (
    <li className={`flex gap-3 ${!done && !current ? "opacity-60" : ""}`} aria-current={current ? "step" : undefined}>
      <StepBadge n={n} done={done} dim={!done && !current} />
      <div className="min-w-0 flex-1 space-y-2 pb-5">
        <h3 className="pt-0.5 text-sm font-semibold text-fg">{title}</h3>
        {children}
      </div>
    </li>
  );
}

export function ProviderSetup({ initial, providers: known, onReady, onSelect }: { initial?: ProviderId; providers?: ProviderInfo[]; onReady(id: ProviderId): void; onSelect?(id: ProviderId): void }) {
  const { t } = useTranslation();
  const [providers, setProviders] = useState<ProviderInfo[]>(known ?? []);
  const [selected, setSelected] = useState<ProviderId | null>(initial ?? null);
  const [defaultId, setDefaultId] = useState<string | null>(() => readLastProvider());
  const [device, setDevice] = useState<LoginStart | null>(null);
  const [useKey, setUseKey] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // The parent's selector can change the shown provider.
  useEffect(() => {
    if (initial) setSelected(initial);
  }, [initial]);

  const refresh = useCallback(() => agentClient.providers().then(setProviders, () => {}), []);

  // Poll every 2 s (1 s while an install or sign-in is pending); the timer is cleared on unmount.
  const fast = providers.some((p) => p.installing || p.loginPending);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), fast ? 1000 : 2000);
    return () => clearInterval(timer);
  }, [refresh, fast]);

  const ordered = ORDER.map((id) => providers.find((p) => p.id === id)).filter((p): p is ProviderInfo => !!p);
  const info = ordered.find((p) => p.id === (selected ?? ordered.find((p) => !isReady(p))?.id ?? ordered[0]?.id));

  // A finished sign-in ends the device-code display.
  useEffect(() => {
    if (info?.signedIn) setDevice(null);
  }, [info?.signedIn]);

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
      void refresh();
    }
  };
  const select = (id: ProviderId) => {
    setSelected(id);
    writeLastProvider(id);
    setDefaultId(id);
    onSelect?.(id);
    setError(null);
    setDevice(null);
    setUseKey(false);
    setApiKey("");
  };

  /** Codex device-code sign-in. The tab opens synchronously on the click so popup blockers allow it. */
  const signInCodex = () => {
    const win = window.open("", "_blank");
    void act(async () => {
      try {
        const start = await agentClient.login("codex");
        if (start.verificationUrl) {
          if (win) win.location.href = start.verificationUrl;
          else window.open(start.verificationUrl, "_blank");
          setDevice(start);
        } else win?.close();
      } catch (e) {
        win?.close();
        throw e;
      }
    });
  };
  const cancel = (id: ProviderId) =>
    act(async () => {
      setDevice(null);
      await agentClient.cancelLogin(id);
    });
  const copyCode = () => {
    void navigator.clipboard?.writeText(device?.userCode ?? "").then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  const err = error && <p role="alert" className="banner banner-danger">{error}</p>;
  const muted = "text-sm text-muted";
  const link = "text-brand underline underline-offset-2";

  /** Step 1 of every provider: install or update its CLI (none is bundled, #173). */
  const installStep = (p: ProviderInfo) => {
    // The CLI's own name: Claude's is "Claude Code".
    const name = p.id === "claude" ? "Claude Code" : NAMES[p.id];
    const done = p.installed && !p.needsUpdate;
    return (
      <Step n={1} title={t("xrpcode.agent.stepInstall", "Install")} done={done} current={!done}>
        {done ? (
          <p className={muted}>{p.version ? t("xrpcode.agent.found", "{name} {version} found").replace("{name}", name).replace("{version}", p.version) : t("xrpcode.agent.foundNoVersion", "{name} found").replace("{name}", name)}</p>
        ) : p.installing ? (
          <p className={`${muted} flex items-center gap-2`}>
            <Loader2 aria-hidden className="animate-spin" size={16} />
            {t("xrpcode.agent.installing", "Downloading {name}…").replace("{name}", name)}
          </p>
        ) : !p.canInstall ? (
          <p className={muted}>
            {t("xrpcode.agent.installManually", "Install {name} from").replace("{name}", name)}{" "}
            <a className={link} href={MANUAL_INSTALL[p.id]} target="_blank" rel="noreferrer">
              {MANUAL_INSTALL[p.id]}
            </a>
          </p>
        ) : (
          <div className="space-y-2">
            {p.installError && <p role="alert" className="banner banner-danger">{p.installError}</p>}
            <button className="btn btn-primary" disabled={busy} onClick={() => act(() => agentClient.install(p.id))}>
              {p.installError
                ? t("xrpcode.agent.tryAgain", "Try again")
                : p.needsUpdate
                  ? t("xrpcode.agent.update", "Update {name}").replace("{name}", name)
                  : t("xrpcode.agent.install", "Install {name}").replace("{name}", name)}
            </button>
          </div>
        )}
      </Step>
    );
  };

  /** Step 3 for every provider. */
  const readyStep = (p: ProviderInfo, extra?: ReactNode) => (
    <Step n={3} title={t("xrpcode.agent.stepReady", "Ready")} done={isReady(p)} current={false}>
      {isReady(p) && (
        <div className="space-y-2">
          <p className={muted}>{p.account ? t("xrpcode.agent.signedInAs", "Signed in as {account}").replace("{account}", p.account) : t("xrpcode.agent.signedIn", "Signed in")}</p>
          {extra}
          <button className="btn btn-primary" onClick={() => onReady(p.id)}>
            {t("xrpcode.agent.startChatting", "Start chatting")}
          </button>
        </div>
      )}
    </Step>
  );

  const codexSteps = (p: ProviderInfo) => {
    const installed = p.installed && !p.needsUpdate;
    return (
      <>
        {installStep(p)}
        <Step n={2} title={t("xrpcode.agent.stepSignIn", "Sign in")} done={p.signedIn} current={installed && !p.signedIn}>
          {installed && !p.signedIn && (
            <div className="space-y-3">
              {device?.userCode ? (
                <div className="space-y-2">
                  <p className={muted}>{t("xrpcode.agent.enterCode", "Enter this code on the OpenAI page:")}</p>
                  <div className="flex items-center gap-3">
                    <code data-testid="device-code" className="select-all rounded-lg border border-line bg-surface-2 px-4 py-2 font-mono text-2xl font-semibold tracking-widest text-fg">{device.userCode}</code>
                    <button className="btn btn-secondary btn-sm" onClick={copyCode}>
                      {copied ? <Check size={14} /> : <Copy size={14} />}
                      {copied ? t("xrpcode.agent.copied", "Copied") : t("xrpcode.agent.copy", "Copy")}
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-sm">
                    <a className={`${link} inline-flex items-center gap-1`} href={device.verificationUrl} target="_blank" rel="noreferrer">
                      <ExternalLink size={13} />
                      {t("xrpcode.agent.openAgain", "Open the sign-in page again")}
                    </a>
                    <button className="btn btn-ghost btn-sm" onClick={() => cancel("codex")}>{t("xrpcode.agent.cancel", "Cancel")}</button>
                  </div>
                </div>
              ) : (
                <button className="btn btn-primary" disabled={busy} onClick={signInCodex}>
                  {t("xrpcode.agent.signInChatgpt", "Sign in with ChatGPT")}
                </button>
              )}
              {!device && !useKey && (
                <button className={`${link} block text-sm`} onClick={() => setUseKey(true)}>
                  {t("xrpcode.agent.useKey", "Use an API key instead")}
                </button>
              )}
              {useKey && !device && (
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void act(async () => {
                      await agentClient.login("codex", { apiKey: apiKey.trim() });
                      setApiKey("");
                    });
                  }}
                >
                  <input type="password" aria-label={t("xrpcode.agent.openaiKey", "OpenAI API key")} className="input flex-1" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
                  <button className="btn btn-primary" disabled={busy || !apiKey.trim()}>{t("xrpcode.agent.save", "Save")}</button>
                </form>
              )}
            </div>
          )}
        </Step>
        {readyStep(p)}
      </>
    );
  };

  // Claude Code is the user's own install (#173: no agent is bundled). The key step is done as
  // soon as a key is stored (`account` set), even while Claude Code still needs installing.
  const claudeSteps = (p: ProviderInfo) => {
    const installed = p.installed && !p.needsUpdate;
    const hasKey = p.account !== null;
    return (
    <>
      {installStep(p)}
      <Step n={2} title={t("xrpcode.agent.addKey", "Add your API key")} done={hasKey} current={installed && !hasKey}>
        {installed && !hasKey && (
          <div className="space-y-2">
            <p className={muted}>
              {t("xrpcode.agent.claudeBilled", "Anthropic bills the key's owner for what you use.")}{" "}
              <a className={link} href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer">
                {t("xrpcode.agent.getKey", "Get a key")}
              </a>
            </p>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void act(async () => {
                  await agentClient.saveClaudeKey(apiKey.trim());
                  setApiKey("");
                });
              }}
            >
              <input type="password" aria-label={t("xrpcode.agent.anthropicKey", "Anthropic API key")} className="input flex-1" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
              <button className="btn btn-primary" disabled={busy || !apiKey.trim()}>{t("xrpcode.agent.save", "Save")}</button>
            </form>
          </div>
        )}
      </Step>
      {readyStep(
        p,
        <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => act(() => agentClient.deleteClaudeKey())}>
          {t("xrpcode.agent.removeKey", "Remove key")}
        </button>,
      )}
    </>
    );
  };

  const antigravitySteps = (p: ProviderInfo) => (
    <>
      {installStep(p)}
      <Step n={2} title={t("xrpcode.agent.stepSignIn", "Sign in")} done={p.signedIn} current={p.installed && !p.signedIn}>
        {p.installed && !p.signedIn &&
          (p.loginPending ? (
            <div className="space-y-2">
              <p className={`${muted} flex items-center gap-2`}>
                <Loader2 aria-hidden className="animate-spin" size={16} />
                {t("xrpcode.agent.finishBrowser", "Finish signing in in the browser window that opened.")}
              </p>
              <button className="btn btn-ghost btn-sm" onClick={() => cancel("antigravity")}>{t("xrpcode.agent.cancel", "Cancel")}</button>
            </div>
          ) : (
            <button className="btn btn-primary" disabled={busy} onClick={() => act(async () => void (await agentClient.login("antigravity")))}>
              {t("xrpcode.agent.signInGoogle", "Sign in with Google")}
            </button>
          ))}
      </Step>
      {readyStep(p)}
    </>
  );

  const signInWith: Record<ProviderId, string> = {
    codex: t("xrpcode.agent.withCodex", "ChatGPT account or OpenAI API key"),
    claude: t("xrpcode.agent.withClaude", "Anthropic API key"),
    antigravity: t("xrpcode.agent.withAntigravity", "Google account"),
  };

  const defaultCard = ordered.find((p) => p.id === defaultId)?.id ?? ordered.find(isReady)?.id ?? null;

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-8">
      <div>
        <h2 className="text-xl font-semibold text-fg">{t("xrpcode.agent.connectTitle", "Connect an AI agent")}</h2>
        <p className="mt-1 text-muted">{t("xrpcode.agent.connectHint", "Your agent runs on this computer with your own account. Pick one to set up.")}</p>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {ordered.map((p) => {
          const chip = isReady(p)
            ? { cls: "chip-success", text: p.account ? t("xrpcode.agent.readyAccount", "Ready · {account}").replace("{account}", p.account) : t("xrpcode.agent.ready", "Ready") }
            : p.installed && p.needsUpdate
              ? { cls: "chip-warning", text: t("xrpcode.agent.updateNeeded", "Update needed") }
              : { cls: "", text: t("xrpcode.agent.notSetUp", "Not set up") };
          const active = info?.id === p.id;
          const isDefault = defaultCard === p.id;
          return (
            <button
              key={p.id}
              type="button"
              aria-pressed={active}
              onClick={() => select(p.id)}
              className={`card card-interactive flex flex-col items-start gap-2 p-4 text-left ${active ? "ring-2 ring-brand" : ""}`}
            >
              <div className="flex w-full items-start justify-between gap-2">
                <ProviderLogo id={p.id} size={32} className="text-fg" />
                {isDefault && <span className="chip chip-brand">{t("xrpcode.agent.default", "Default")}</span>}
              </div>
              <span className="font-semibold text-fg">{NAMES[p.id]}</span>
              <span className="text-sm text-muted">{signInWith[p.id]}</span>
              <span className={`chip ${chip.cls}`}>{chip.text}</span>
            </button>
          );
        })}
      </div>
      {info && (
        <div className="card space-y-3 p-5">
          <h3 className="flex items-center gap-2 text-lg font-semibold text-fg">
            <ProviderLogo id={info.id} size={22} className="text-fg" />
            {NAMES[info.id]}
          </h3>
          <ol className="list-none">{info.id === "codex" ? codexSteps(info) : info.id === "claude" ? claudeSteps(info) : antigravitySteps(info)}</ol>
          {err}
          {info.installed && !info.needsUpdate && (
            <ExternalAgent key={info.id} id={info.id} name={info.id === "claude" ? "Claude Code" : NAMES[info.id]} />
          )}
        </div>
      )}
    </div>
  );
}
