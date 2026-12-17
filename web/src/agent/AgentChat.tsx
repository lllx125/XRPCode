// The robot page's Agent subpage: Settings, New chat, the chat history, the selected chat and
// the agent setup page (#175: no provider selector; New chat picks the default agent).
import { useCallback, useEffect, useState } from "react";
import { ChevronDown, Pencil, Plus, Settings, Sparkles, Trash2 } from "lucide-react";
import type { AgentProviderId, Chat, ProviderInfo } from "@xrpcode/core";
import type { CurrentRobot } from "@/site/RobotContext";
import { useTranslation } from "@/site/i18n";
import { agentClient } from "./agent-client";
import { readLastChat, writeLastChat } from "./last-chat";
import { applyFirstMessageTitle, ChatView } from "./ChatView";
import { ProviderSetup } from "./ProviderSetup";
import { ProviderLogo } from "./logos";

/** Agent order for the default choice and the New chat menu. */
const IDS: AgentProviderId[] = ["codex", "claude", "antigravity"];
const NAMES: Record<AgentProviderId, string> = { codex: "Codex", claude: "Claude", antigravity: "Antigravity" };
/** The agent of the last chat created in this browser (spec: `xrpcode.agent.lastProvider`). */
const LAST_PROVIDER_KEY = "xrpcode.agent.lastProvider";

const isReady = (p?: ProviderInfo) => !!p && p.installed && !p.needsUpdate && p.signedIn;

function readLastProvider(): string | null {
  try {
    return localStorage.getItem(LAST_PROVIDER_KEY);
  } catch {
    return null;
  }
}
function writeLastProvider(id: AgentProviderId): void {
  try {
    localStorage.setItem(LAST_PROVIDER_KEY, id);
  } catch {
    /* storage unavailable: the default falls back to the first ready agent */
  }
}

export function AgentChat({ robot }: { robot: CurrentRobot }) {
  const { t } = useTranslation();
  const robotId = robot.robotId;
  const [providers, setProviders] = useState<ProviderInfo[] | null>(null);
  const [showSetup, setShowSetup] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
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
  // Block bodies (#174): an effect must return nothing or a cleanup function.
  useEffect(() => {
    loadProviders();
  }, [loadProviders]);
  useEffect(() => {
    loadChats();
  }, [loadChats]);
  // Remember the selected chat so the sidebar and the next visit show the same one.
  useEffect(() => {
    if (robotId && chatId) writeLastChat(robotId, chatId);
  }, [robotId, chatId]);

  const readyIds = IDS.filter((id) => isReady(providers?.find((p) => p.id === id)));
  const last = readLastProvider();
  const defaultAgent: AgentProviderId | null = readyIds.find((id) => id === last) ?? readyIds[0] ?? null;
  const selected = chats.find((c) => c.id === chatId);
  const selectedInfo = selected ? providers?.find((p) => p.id === selected.provider) : undefined;

  const create = async (id: AgentProviderId) => {
    setMenuOpen(false);
    if (!robotId) return;
    try {
      const chat = await agentClient.createChat(robotId, id);
      writeLastProvider(id);
      setChats((c) => [chat, ...c]);
      setChatId(chat.id);
      setShowSetup(false); // a new chat replaces the setup page (#174)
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

  // The setup page shows when asked for (Settings), when no agent is ready, or when the selected
  // chat's agent is not ready; it opens at that agent.
  const needSetup = !!providers && (showSetup || readyIds.length === 0 || (!!selected && !isReady(selectedInfo)));
  const setupAt: AgentProviderId = (selected && !isReady(selectedInfo) ? selected.provider : null) ?? defaultAgent ?? "codex";

  return (
    <div className="flex h-full min-h-0 flex-col bg-bg md:flex-row">
      {/* Left column: Settings, New chat, divider, chat history (stacked above the chat on phones) */}
      <aside className="flex max-h-56 shrink-0 flex-col border-b border-line bg-surface md:max-h-none md:w-64 md:border-b-0 md:border-r">
        <div className="space-y-1.5 px-3 py-2.5">
          <button
            type="button"
            aria-pressed={showSetup}
            className={`btn btn-ghost btn-sm w-full justify-start ${showSetup ? "bg-surface-2 text-fg" : ""}`}
            onClick={() => setShowSetup(true)}
          >
            <Settings size={15} />
            {t("xrpcode.agent.settings", "Settings")}
          </button>
          <div className="relative flex">
            <button
              className={`btn btn-primary btn-sm flex-1 ${readyIds.length > 1 ? "rounded-r-none" : ""}`}
              disabled={!defaultAgent}
              onClick={() => defaultAgent && void create(defaultAgent)}
            >
              <Plus size={14} />
              {t("xrpcode.agent.newChat", "New chat")}
            </button>
            {readyIds.length > 1 && (
              <button
                className="btn btn-primary btn-sm rounded-l-none border-l border-white/25 px-2"
                aria-label={t("xrpcode.agent.newChatWith", "New chat with…")}
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((o) => !o)}
              >
                <ChevronDown size={14} />
              </button>
            )}
            {menuOpen && (
              <ul role="menu" className="absolute left-0 right-0 top-full z-20 mt-1 rounded-lg border border-line bg-surface p-1 shadow-lg">
                {readyIds.map((id) => (
                  <li key={id}>
                    <button role="menuitem" className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-fg hover:bg-surface-2" onClick={() => void create(id)}>
                      <ProviderLogo id={id} size={16} />
                      {NAMES[id]}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        <div className="mx-3 border-t border-line" />
        <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 py-2">
          {chats.map((c) => (
            <li key={c.id} className={`group flex items-center gap-1 rounded-lg ${c.id === chatId && !showSetup ? "bg-brand-soft" : "hover:bg-surface-2"}`}>
              <button
                className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-sm text-fg"
                aria-current={c.id === chatId}
                onClick={() => {
                  setChatId(c.id);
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
              initial={setupAt}
              onReady={() => {
                setShowSetup(false);
                loadProviders();
              }}
            />
          ) : chatId ? (
            <ChatView
              slug={robot.slug}
              chatId={chatId}
              onUserMessage={(text) => setChats((list) => list.map((c) => (c.id === chatId ? applyFirstMessageTitle(c, text) : c)))}
            />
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
