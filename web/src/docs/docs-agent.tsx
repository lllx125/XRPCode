// Agent sidebar next to the docs pages (specs/doc.md -> docs-agent.tsx).
import type { AIChatOptions } from "fumadocs-ui/layouts/shared";
import { Sparkles } from "lucide-react";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { probeApp } from "@/connection/app-client";
import { readLastRobot, useAgentSidebarOpen, type LastRobot } from "@/site/agent-sidebar";
import { useMediaQuery } from "@/site/media";
import { PHONE_QUERY } from "@/site/routes";

// The chat renderer is large; readers without the app never download it.
const AgentSidebar = lazy(() => import("@/agent/AgentSidebar").then((m) => ({ default: m.AgentSidebar })));

/**
 * The robot to chat about, or `null` when the sidebar is not offered. Only a browser that
 * already used a robot through the app looks for the app; other readers never probe it.
 */
function useAgentRobot(): LastRobot | null {
  const phone = useMediaQuery(PHONE_QUERY); // phones only drive robots
  const [robot, setRobot] = useState<LastRobot | null>(null);
  useEffect(() => {
    const last = phone ? null : readLastRobot();
    if (!last) {
      setRobot(null);
      return;
    }
    let cancelled = false;
    const check = () => void probeApp().then((app) => !cancelled && setRobot(app ? last : null));
    check();
    window.addEventListener("focus", check); // the app may have been started meanwhile
    return () => {
      cancelled = true;
      window.removeEventListener("focus", check);
    };
  }, [phone]);
  return robot;
}

/** What `docs.tsx` hands to the docs layout: the toggle button and, while open, the chat panel. */
export function useDocsAgent(): { button: ReactNode; aiChat: AIChatOptions | undefined } {
  const robot = useAgentRobot();
  const { open, toggle } = useAgentSidebarOpen();
  if (!robot) return { button: null, aiChat: undefined };
  const panel = (
    <Suspense fallback={null}>
      <AgentSidebar robot={robot} onClose={toggle} />
    </Suspense>
  );
  return {
    button: (
      <button
        type="button"
        className={"icon-btn " + (open ? "text-brand" : "")}
        aria-label="Agent sidebar"
        aria-pressed={open}
        title={open ? "Hide the agent" : "Show the agent"}
        onClick={toggle}
      >
        <Sparkles size={18} />
      </button>
    ),
    aiChat: open ? { open, onOpenChange: toggle, panel } : undefined,
  };
}
