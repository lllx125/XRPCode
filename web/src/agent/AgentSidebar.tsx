// Agent panel next to any robot subpage (specs/agent.md -> "web/src/agent/AgentSidebar.tsx").
// Shows only the last opened chat; the Agent tab is the full-screen agent with the chat list.
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Maximize2, X } from "lucide-react";
import type { Chat } from "@xrpcode/core";
import type { CurrentRobot } from "@/site/RobotContext";
import { useTranslation } from "@/site/i18n";
import { subpageHref } from "@/site/routes";
import { agentClient } from "./agent-client";
import { applyFirstMessageTitle, ChatView } from "./ChatView";
import { readLastChat } from "./last-chat";

export function AgentSidebar({ robot, onClose }: { robot: Pick<CurrentRobot, "slug" | "robotId">; onClose(): void }) {
  const { t } = useTranslation();
  const robotId = robot.robotId;
  const [chat, setChat] = useState<Chat | null>(null);
  const [loaded, setLoaded] = useState(false);
  const fullScreen = subpageHref(robot.slug, "agent");

  // Pick the last opened chat if it still exists, else the newest one.
  useEffect(() => {
    setLoaded(false);
    if (!robotId) {
      setChat(null);
      setLoaded(true);
      return;
    }
    let live = true;
    agentClient.chats(robotId).then(
      (list) => {
        if (!live) return;
        const last = readLastChat(robotId);
        setChat(list.find((c) => c.id === last) ?? list[0] ?? null);
        setLoaded(true);
      },
      () => live && setLoaded(true),
    );
    return () => {
      live = false;
    };
  }, [robotId]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-bg">
      <div className="flex items-center gap-2 border-b border-line bg-surface px-3 py-2 text-sm">
        <span className="font-semibold">{t("xrpcode.agent.title", "Agent")}</span>
        {chat && <span className="min-w-0 flex-1 truncate text-muted">{chat.title || t("xrpcode.agent.newChat", "New chat")}</span>}
        <span className={chat ? "" : "flex-1"} />
        <Link to={fullScreen} className="icon-btn" title={t("xrpcode.agent.openFull", "Open full screen")} aria-label={t("xrpcode.agent.openFull", "Open full screen")}>
          <Maximize2 size={16} />
        </Link>
        <button type="button" className="icon-btn" aria-label={t("xrpcode.agent.closeSidebar", "Close agent sidebar")} title={t("xrpcode.agent.close", "Close")} onClick={onClose}>
          <X size={16} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {chat ? (
          <ChatView
            slug={robot.slug}
            chatId={chat.id}
            onUserMessage={(text) => setChat((c) => (c ? applyFirstMessageTitle(c, text) : c))}
          />
        ) : (
          loaded && (
            <p className="p-4 text-sm text-muted">
              {t("xrpcode.agent.noChat", "No chat yet.")}{" "}
              <Link to={fullScreen} className="text-brand underline underline-offset-2">
                {t("xrpcode.agent.startInTab", "Start one in the Agent tab")}
              </Link>
            </p>
          )
        )}
      </div>
    </div>
  );
}
