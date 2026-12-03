/**
 * Agent chat types shared by the local app and the website
 * (see `specs/agent.md` -> "core/src/agent/types.ts").
 *
 * Pure TypeScript: no DOM, no Node built-ins.
 */

export type AgentProviderId = "codex" | "claude";

/** The user's answer to an approval card. */
export type ApprovalDecision = "accept" | "accept_for_chat" | "decline";

/** Events are cut to this many characters in `output` / `diff` fields. */
export const MAX_EVENT_TEXT = 16 * 1024;

/**
 * Events sent to the browser and stored in the chat log (`output` and `diff`
 * are cut to 16 KB, see `MAX_EVENT_TEXT`).
 */
export type AgentEvent =
  /** A message the user sent. */
  | { type: "user"; text: string }
  /** Streamed assistant text; never stored, the final `assistant` event is. */
  | { type: "delta"; text: string }
  | { type: "assistant"; text: string }
  /** An MCP tool call or one of the provider's own tools (shell command, file read). */
  | { type: "tool"; id: string; name: string; input: unknown; status: "running" | "done" | "error"; output?: string }
  | { type: "file_change"; id: string; path: string; diff: string; status: string }
  | { type: "approval_request"; requestId: string; kind: "robot" | "command" | "file"; summary: string; detail: string }
  | { type: "approval_resolved"; requestId: string; decision: string }
  | { type: "turn_end"; reason: "done" | "interrupted" | "error"; error?: string }
  | { type: "status"; provider: AgentProviderId; ready: boolean; message?: string };

/** An item of `GET /providers`. */
export interface ProviderInfo {
  id: AgentProviderId;
  label: string;
  installed: boolean;
  signedIn: boolean;
  account: string | null;
  message: string | null;
}

export interface Chat {
  id: string;
  robotId: string;
  provider: AgentProviderId;
  title: string;
  created: number;
  /** The provider's own thread / session id; `null` until the first turn. */
  providerSession: string | null;
  /** `ask`: robot actions need the user's approval; `allow_robot_actions`: they do not. */
  policy: "ask" | "allow_robot_actions";
  /** Provider tools (Claude's `Bash`, `Edit`, ...) the user allowed for this chat. */
  allowedTools: string[];
}

/** `GET /chats/:id`. */
export interface ChatDetail {
  chat: Chat;
  events: AgentEvent[];
}

/** One CLI in `GET /integrations`. */
export interface CliIntegration {
  installed: boolean;
  registered: boolean;
}

/** `GET /integrations`: status of "use your own Codex / Claude Code" plus the copyable commands. */
export interface IntegrationsInfo {
  codex: CliIntegration;
  claude: CliIntegration;
  commands: { codex: string; claude: string };
  /** The MCP server URL the commands register. */
  mcpUrl: string;
}

/** Cuts `text` to `MAX_EVENT_TEXT` characters (for `output` and `diff` fields of events). */
export function cutEventText(text: string): string {
  return text.length > MAX_EVENT_TEXT ? text.slice(0, MAX_EVENT_TEXT) + "\n… (cut)" : text;
}
