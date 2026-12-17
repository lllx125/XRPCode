// The robot page's Agent subpage: provider selector, chat list, the selected chat, agent setup.
import { useCallback, useEffect, useState } from "react";
import { Pencil, Plus, Settings2, Sparkles, Trash2 } from "lucide-react";
import type { AgentProviderId, Chat, ProviderInfo } from "@xrpcode/core";
import type { CurrentRobot } from "@/site/RobotContext";
import { useTranslation } from "@/site/i18n";
import { agentClient } from "./agent-client";
import { readLastChat, writeLastChat } from "./last-chat";
import { ChatView } from "./ChatView";
import { ProviderSetup } from "./ProviderSetup";
import { ProviderLogo } from "./logos";

const IDS: AgentProviderId[] = ["codex", "claude", "antigravity"];
const NAMES: Record<AgentProviderId, string> = { codex: "Codex", claude: "Claude", antigravity: "Antigravity" };
const isReady = (p?: ProviderInfo) => !!p && p.installed && !p.needsUpdate && p.signedIn;

export function AgentChat({ robot }: { robot: CurrentRobot }) {
  const { t } = useTranslation();
  const robotId = robot.robotId;
  const [providers, setProviders] = useState<ProviderInfo[] | null>(null);
  const [provider, setProvider] = useState<AgentProviderId | null>(null);
  const [showSetup, setShowSetup] = useState(false);
  const [chats, setChats] = useState<Chat[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadProviders = useCallback(() => {
    agentClient.providers().then(setProviders, (e: Error) => setError(e.message));
  }, []);
  const loadChats = useCallback(() => {
    if (!robotId) return;
    agentClient.chats(robotId).then(
      (list) => {
        setChats(list);
        // Reopen the chat used last (here or in the sidebar), else the newest one.
        const last = readLastChat(robotId);
        setChatId((cur) => cur ?? (list.some((c) => c.id === last) ? last : (list[0]?.id ?? null)));
      },
      (e: Error) => setError(e.message),
    );
  }, [robotId]);
  useEffect(loadProviders, [loadProviders]);
  useEffect(loadChats, [loadChats]);
  // Remember the selected chat so the sidebar and the next visit show the same one.
  useEffect(() => {
    if (robotId && chatId) writeLastChat(robotId, chatId);
  }, [robotId, chatId]);

  // The selected provider defaults to the chat's provider, else the first ready one.
  const chatProvider = chats.find((c) => c.id === chatId)?.provider;
  const current: AgentProviderId = provider ?? chatProvider ?? providers?.find(isReady)?.id ?? "codex";
  const info = providers?.find((p) => p.id === current);
  const anyReady = !!providers?.some(isReady);

  const create = async () => {
    if (!robotId) return;
    try {
      const chat = await agentClient.createChat(robotId, current);
      setChats((c) => [chat, ...c]);
      setChatId(chat.id);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const rename = async (c: Chat) => {
    const title = window.prompt(t("xrpcode.agent.renameChat", "Rename chat"), c.title);
    if (!title?.trim()) return;
    try {
      const updated = await agentClient.updateChat(c.id, { title: title.trim() });
      setChats((list) => list.map((x) => (x.id === c.id ? updated : x)));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const remove = async (id: string) => {
    try {
      await agentClient.deleteChat(id);
      setChats((c) => c.filter((x) => x.id !== id));
      setChatId((cur) => (cur === id ? null : cur));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!robotId) return <p className="p-6 text-muted">{t("xrpcode.agent.selectRobot", "Connect the robot once to start a chat.")}</p>;

  const needSetup = !!providers && (showSetup || !anyReady || !isReady(info));
  return (
    <div className="flex h-full min-h-0 flex-col bg-bg md:flex-row">
      {/* Left column: provider selector and the robot's chats (stacked above the chat on phones) */}
      <aside className="flex max-h-56 shrink-0 flex-col border-b border-line bg-surface md:max-h-none md:w-64 md:border-b-0 md:border-r">
        <div className="flex items-center gap-2 px-3 py-2.5">
          <div role="group" aria-label={t("xrpcode.agent.provider", "Provider")} className="flex flex-1 gap-1 rounded-lg bg-surface-2 p-0.5">
            {IDS.map((id) => {
              const ok = isReady(providers?.find((p) => p.id === id));
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={current === id}
                  aria-label={NAMES[id]}
                  title={NAMES[id]}
                  onClick={() => {
                    setProvider(id);
                    setShowSetup(false);
                  }}
                  className={`relative flex flex-1 items-center justify-center rounded-md py-1.5 ${current === id ? "bg-surface text-fg shadow-sm" : "text-muted hover:text-fg"}`}
                >
                  <ProviderLogo id={id} size={18} />
                  {ok && <span aria-hidden className="dot dot-success absolute right-1 top-1 !h-1.5 !w-1.5 !shadow-none" />}
                </button>
              );
            })}
          </div>
          <button className="btn btn-ghost btn-sm" aria-label={t("xrpcode.agent.agents", "Agents")} title={t("xrpcode.agent.agents", "Agents")} onClick={() => setShowSetup(true)}>
            <Settings2 size={16} />
          </button>
        </div>
        <div className="px-3 pb-2">
          <button className="btn btn-primary btn-sm w-full" disabled={!isReady(info)} onClick={create}>
            <Plus size={14} />
            {t("xrpcode.agent.newChat", "New chat")}
          </button>
        </div>
        <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
          {chats.map((c) => (
            <li key={c.id} className={`group flex items-center gap-1 rounded-lg ${c.id === chatId ? "bg-brand-soft" : "hover:bg-surface-2"}`}>
              <button
                className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-sm text-fg"
                aria-current={c.id === chatId}
                onClick={() => {
                  setChatId(c.id);
                  setProvider(c.provider);
                  setShowSetup(false);
                }}
              >
                <ProviderLogo id={c.provider} size={14} className="shrink-0" />
                <span className="truncate">{c.title || t("xrpcode.agent.newChat", "New chat")}</span>
              </button>
              <button className="btn btn-ghost btn-sm" aria-label={t("xrpcode.agent.renameChat", "Rename chat")} onClick={() => rename(c)}>
                <Pencil size={13} />
              </button>
              <button className="btn btn-ghost btn-sm" aria-label={t("xrpcode.agent.deleteChat", "Delete chat")} onClick={() => remove(c.id)}>
                <Trash2 size={13} />
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {error && <p role="alert" className="banner banner-danger m-3">{error}</p>}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {needSetup ? (
            <ProviderSetup
              initial={current}
              onReady={(id) => {
                setProvider(id);
                setShowSetup(false);
                loadProviders();
              }}
            />
          ) : chatId ? (
            <ChatView slug={robot.slug} chatId={chatId} />
          ) : (
            <div className="mx-auto flex max-w-md flex-col items-center px-6 py-16 text-center">
              <div aria-hidden="true" className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-brand to-brand-2 text-brand-fg">
                <Sparkles size={22} />
              </div>
              <p className="text-muted">{t("xrpcode.agent.startHint", "Start a new chat to ask the agent to write code or drive the robot.")}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
