// The last opened agent chat per robot, the default agent and model, and unsent drafts (specs/agent.md -> "web/src/agent/last-chat.ts").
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

/** `getItem` / `setItem` that ignore blocked or full storage; an empty value removes the key. */
function read(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function write(k: string, value: string | null): void {
  try {
    if (value) localStorage.setItem(k, value);
    else localStorage.removeItem(k);
  } catch {
    /* storage blocked or full */
  }
}

/** The unsent text of a chat's input box (#200). */
export const readDraft = (chatId: string): string => read("xrpcode.agent.draft." + chatId) ?? "";
export const writeDraft = (chatId: string, text: string): void => write("xrpcode.agent.draft." + chatId, text);

/** The model last picked for an agent, used for its new chats (#181); `null` = its default. */
export const readLastModel = (provider: AgentProviderId): string | null => read("xrpcode.agent.lastModel." + provider);
export const writeLastModel = (provider: AgentProviderId, model: string | null): void => write("xrpcode.agent.lastModel." + provider, model);
