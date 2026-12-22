// Typed wrappers for the app's `/api/agent` routes and the per-chat event socket.
import type { AgentEvent, AgentModel, AgentProviderId, ApprovalDecision, Chat, ChatDetail, ImageUpload, LoginStart, ProviderInfo } from "@xrpcode/core";
import { appRequest, appSocket } from "@/connection/app-client";

const BASE = "/api/agent";

export class AgentClient {
  providers(): Promise<ProviderInfo[]> {
    return appRequest(`${BASE}/providers`);
  }

  /** Starts the app's one-click install or update of a CLI (returns at once; poll `providers()`). */
  install(id: AgentProviderId): Promise<void> {
    return appRequest(`${BASE}/providers/${id}/install`, { method: "POST" });
  }

  /**
   * Starts a sign-in. Codex returns a device code (`{verificationUrl, userCode}`), or `{}` when
   * `apiKey` signs in directly; Antigravity returns `{}` (the app opens the browser itself).
   */
  login(id: "codex" | "antigravity", opts: { apiKey?: string } = {}): Promise<LoginStart> {
    return appRequest(`${BASE}/providers/${id}/login`, { method: "POST", json: opts.apiKey ? { apiKey: opts.apiKey } : {}, timeoutMs: 30_000 });
  }

  /** Whether the user's own agent (terminal or app) knows XRPCode's tools (#180). */
  external(id: AgentProviderId): Promise<{ registered: boolean }> {
    return appRequest(`${BASE}/providers/${id}/external`, { timeoutMs: 40_000 });
  }

  /** Adds XRPCode's tools to the user's own agent, or removes them. */
  setExternal(id: AgentProviderId, registered: boolean): Promise<void> {
    return appRequest(`${BASE}/providers/${id}/external`, { method: registered ? "POST" : "DELETE", timeoutMs: 100_000 });
  }

  cancelLogin(id: AgentProviderId): Promise<void> {
    return appRequest(`${BASE}/providers/${id}/login/cancel`, { method: "POST" });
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

  createChat(robotId: string, provider: AgentProviderId, model: string | null = null): Promise<Chat> {
    return appRequest(`${BASE}/chats`, { method: "POST", json: { robotId, provider, model } });
  }

  /** Models the user can pick; `[]` when the agent has no list (#181). The first call may start the CLI. */
  models(id: AgentProviderId): Promise<AgentModel[]> {
    return appRequest(`${BASE}/providers/${id}/models`, { timeoutMs: 30_000 });
  }

  chat(id: string): Promise<ChatDetail> {
    return appRequest(`${BASE}/chats/${id}`);
  }

  updateChat(id: string, patch: { title?: string; policy?: Chat["policy"]; model?: string | null }): Promise<Chat> {
    return appRequest(`${BASE}/chats/${id}`, { method: "PATCH", json: patch });
  }

  deleteChat(id: string): Promise<void> {
    return appRequest(`${BASE}/chats/${id}`, { method: "DELETE" });
  }

  /** Sends a message; a turn that is still running is interrupted first (#197), so this can take a while. */
  send(id: string, text: string, images: ImageUpload[] = []): Promise<void> {
    return appRequest(`${BASE}/chats/${id}/messages`, { method: "POST", json: { text, images }, timeoutMs: 60_000 });
  }

  /** The bytes of an image of a message (#193). */
  image(id: string, name: string): Promise<Uint8Array> {
    return appRequest(`${BASE}/chats/${id}/images/${encodeURIComponent(name)}`);
  }

  interrupt(id: string): Promise<void> {
    return appRequest(`${BASE}/chats/${id}/interrupt`, { method: "POST" });
  }

  resolve(requestId: string, decision: ApprovalDecision): Promise<void> {
    return appRequest(`${BASE}/approvals/${requestId}`, { method: "POST", json: { decision } });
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
