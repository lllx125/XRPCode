// The last opened agent chat per robot and the default agent provider (specs/agent.md -> "web/src/agent/last-chat.ts").
// Shared across the Agent tab, sidebar, and provider setup.
import type { AgentProviderId } from "@xrpcode/core";

const key = (robotId: string) => "xrpcode.agent.lastChat." + robotId;
/** The agent of the last chat created or picked in Settings (spec: `xrpcode.agent.lastProvider`). */
const LAST_PROVIDER_KEY = "xrpcode.agent.lastProvider";

export function readLastChat(robotId: string): string | null {
  try {
    return localStorage.getItem(key(robotId));
  } catch {
    return null; // storage blocked
  }
}

export function writeLastChat(robotId: string, chatId: string | null): void {
  try {
    if (chatId) localStorage.setItem(key(robotId), chatId);
    else localStorage.removeItem(key(robotId));
  } catch {
    /* storage blocked: the choice lasts until reload */
  }
}

export function readLastProvider(): string | null {
  try {
    return localStorage.getItem(LAST_PROVIDER_KEY);
  } catch {
    return null;
  }
}

export function writeLastProvider(id: AgentProviderId): void {
  try {
    localStorage.setItem(LAST_PROVIDER_KEY, id);
  } catch {
    /* storage blocked: falls back to the first ready agent */
  }
}
