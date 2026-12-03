// Typed wrappers for the app's `/api/agent` routes and the per-chat event socket.
import type { AgentEvent, AgentProviderId, ApprovalDecision, Chat, ChatDetail, IntegrationsInfo, ProviderInfo } from "@xrpcode/core";
import { appRequest, appSocket } from "@/connection/app-client";

const BASE = "/api/agent";

export class AgentClient {
  providers(): Promise<ProviderInfo[]> {
    return appRequest(`${BASE}/providers`);
  }

  /** Codex sign-in; with `apiKey` it signs in directly, else the app opens the browser. */
  codexLogin(apiKey?: string): Promise<{ authUrl: string | null }> {
    return appRequest(`${BASE}/providers/codex/login`, { method: "POST", json: apiKey ? { apiKey } : {} });
  }

  /** Validates and stores the Anthropic key; rejects with `invalid_api_key`. */
  saveClaudeKey(apiKey: string): Promise<void> {
    return appRequest(`${BASE}/providers/claude/api-key`, { method: "POST", json: { apiKey }, timeoutMs: 30_000 });
  }

  deleteClaudeKey(): Promise<void> {
    return appRequest(`${BASE}/providers/claude/api-key`, { method: "DELETE" });
  }

  chats(robotId: string): Promise<Chat[]> {
    return appRequest(`${BASE}/chats?robotId=${encodeURIComponent(robotId)}`);
  }

  createChat(robotId: string, provider: AgentProviderId): Promise<Chat> {
    return appRequest(`${BASE}/chats`, { method: "POST", json: { robotId, provider } });
  }

  chat(id: string): Promise<ChatDetail> {
    return appRequest(`${BASE}/chats/${id}`);
  }

  updateChat(id: string, patch: { title?: string; policy?: Chat["policy"] }): Promise<Chat> {
    return appRequest(`${BASE}/chats/${id}`, { method: "PATCH", json: patch });
  }

  deleteChat(id: string): Promise<void> {
    return appRequest(`${BASE}/chats/${id}`, { method: "DELETE" });
  }

  send(id: string, text: string): Promise<void> {
    return appRequest(`${BASE}/chats/${id}/messages`, { method: "POST", json: { text } });
  }

  interrupt(id: string): Promise<void> {
    return appRequest(`${BASE}/chats/${id}/interrupt`, { method: "POST" });
  }

  resolve(requestId: string, decision: ApprovalDecision): Promise<void> {
    return appRequest(`${BASE}/approvals/${requestId}`, { method: "POST", json: { decision } });
  }

  integrations(): Promise<IntegrationsInfo> {
    return appRequest(`${BASE}/integrations`);
  }

  setIntegration(cli: "codex" | "claude", register: boolean): Promise<void> {
    return appRequest(`${BASE}/integrations/${cli}/${register ? "register" : "unregister"}`, { method: "POST", timeoutMs: 40_000 });
  }

  /**
   * Streams the chat's events (the app first replays a turn in progress). The socket
   * reconnects every 2 s; `onOpen` runs after each (re)connect, before the replay arrives.
   * Returns the unsubscribe function.
   */
  subscribe(chatId: string, cb: (e: AgentEvent) => void, onOpen?: () => void): () => void {
    const socket = appSocket(`${BASE}/chats/${chatId}/events`, {
      onOpen,
      onMessage: (data) => {
        if (typeof data !== "string") return;
        try {
          cb(JSON.parse(data) as AgentEvent);
        } catch {
          /* ignore a malformed frame */
        }
      },
    });
    return () => socket.close();
  }
}

/** The client every Agent component uses (tests replace the module). */
export const agentClient = new AgentClient();
