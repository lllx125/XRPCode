// The last opened agent chat per robot (specs/agent.md -> "web/src/agent/last-chat.ts").
// Shared by the Agent tab and the sidebar so both show the same chat.

const key = (robotId: string) => "xrpcode.agent.lastChat." + robotId;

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
