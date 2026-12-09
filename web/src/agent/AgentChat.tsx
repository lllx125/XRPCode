// The robot page's Agent subpage: provider choice, chat list, the selected chat, terminal setup.
import { useCallback, useEffect, useState } from "react";
import { Sparkles } from "lucide-react";
import type { AgentProviderId, Chat, ProviderInfo } from "@xrpcode/core";
import type { CurrentRobot } from "@/site/RobotContext";
import { useTranslation } from "@/site/i18n";
import { agentClient } from "./agent-client";
import { readLastChat, writeLastChat } from "./last-chat";
import { ChatView } from "./ChatView";
import { ProviderSetup } from "./ProviderSetup";
import { TerminalSetup } from "./TerminalSetup";

export function AgentChat({ robot }: { robot: CurrentRobot }) {
  const { t } = useTranslation();
  const robotId = robot.robotId;
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [provider, setProvider] = useState<AgentProviderId>("codex");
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
  // Remember the selected chat so the sidebar and the next visit show the same one.
  useEffect(() => {
    if (robotId && chatId) writeLastChat(robotId, chatId);
  }, [robotId, chatId]);
  useEffect(loadChats, [loadChats]);

  const info = providers.find((p) => p.id === provider);
  const ready = !!info && info.installed && info.signedIn;

  const create = async () => {
    if (!robotId) return;
    try {
      const chat = await agentClient.createChat(robotId, provider);
      setChats((c) => [chat, ...c]);
      setChatId(chat.id);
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

  if (!robotId) return <p className="p-6 text-muted">{t("xrpcode.agent.selectRobot", "Select a robot to chat with the agent.")}</p>;

  return (
    <div className="flex h-full min-h-0 flex-col bg-bg">
      {/* Toolbar: provider, new chat, chat picker, delete */}
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-4 py-2.5">
        <select aria-label={t("xrpcode.agent.provider", "Provider")} className="input w-auto" value={provider} onChange={(e) => setProvider(e.target.value as AgentProviderId)}>
          <option value="codex">Codex</option>
          <option value="claude">Claude</option>
        </select>
        <button className="btn btn-primary btn-sm" disabled={!ready} onClick={create}>
          {t("xrpcode.agent.newChat", "New chat")}
        </button>
        {chats.length > 0 && (
          <select aria-label={t("xrpcode.agent.chat", "Chat")} className="input w-auto max-w-[16rem]" value={chatId ?? ""} onChange={(e) => setChatId(e.target.value || null)}>
            {chats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title || t("xrpcode.agent.newChat", "New chat")}
              </option>
            ))}
          </select>
        )}
        {chatId && (
          <button className="btn btn-ghost btn-sm" onClick={() => remove(chatId)}>
            {t("xrpcode.agent.deleteChat", "Delete chat")}
          </button>
        )}
      </div>
      {error && <p role="alert" className="banner banner-danger m-3">{error}</p>}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {info && !ready ? (
          <ProviderSetup provider={info} onChanged={loadProviders} />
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
      <div className="border-t border-line bg-surface p-4">
        <div className="mx-auto max-w-3xl">
          <TerminalSetup />
        </div>
      </div>
    </div>
  );
}
