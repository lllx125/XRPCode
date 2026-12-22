// Agent sidebar state shared by the robot shell and the docs pages (specs/site.md -> agent-sidebar.ts).
import { useCallback, useState } from "react";

const OPEN_KEY = "xrpcode.agentSidebar";
const LAST_ROBOT_KEY = "xrpcode.lastRobot";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // storage blocked, or prerendering
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* storage blocked: the choice lasts until reload */
  }
}

/** Whether the Agent sidebar is open; remembered in this browser for every page that shows it. */
export function useAgentSidebarOpen(): { open: boolean; toggle(): void } {
  const [open, setOpen] = useState(() => read(OPEN_KEY) === "open");
  const toggle = useCallback(() => {
    write(OPEN_KEY, open ? null : "open");
    setOpen(!open);
  }, [open]);
  return { open, toggle };
}

/** The robot whose page was open last in app mode; the docs pages chat about it. */
export interface LastRobot {
  slug: string;
  robotId: string;
}

export function readLastRobot(): LastRobot | null {
  try {
    const { slug, robotId } = JSON.parse(read(LAST_ROBOT_KEY) ?? "null") as Record<string, unknown>;
    return typeof slug === "string" && typeof robotId === "string" ? { slug, robotId } : null;
  } catch {
    return null; // nothing stored, or not ours
  }
}

export function writeLastRobot(robot: LastRobot): void {
  write(LAST_ROBOT_KEY, JSON.stringify(robot));
}
