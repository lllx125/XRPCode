/**
 * Agent chat types shared by the local app and the website
 * (see `specs/agent.md` -> "core/src/agent/types.ts").
 *
 * Pure TypeScript: no DOM, no Node built-ins.
 */

/** The agents the chat panel can drive (#171 adds Antigravity). */
export type AgentProviderId = "codex" | "claude" | "antigravity";
/** Spec name for the same type. */
export type ProviderId = AgentProviderId;

/** The user's answer to an approval card. */
export type ApprovalDecision = "accept" | "accept_for_chat" | "decline";

/** Events are cut to this many characters in `output` / `diff` fields. */
export const MAX_EVENT_TEXT = 16 * 1024;

/**
 * Events sent to the browser and stored in the chat log (`output` and `diff`
 * are cut to 16 KB, see `MAX_EVENT_TEXT`).
 */
export type AgentEvent = AgentEventBody & {
  /**
   * When the app sent it (ms since the epoch, strictly increasing, so it also identifies the
   * event when a turn is replayed). Missing in logs written before #179.
   */
  at?: number;
};

type AgentEventBody =
  /** A message the user sent. */
  | { type: "user"; text: string; images?: ChatImage[] }
  /** Streamed assistant text; never stored, the final `assistant` event is. */
  | { type: "delta"; text: string }
  | { type: "assistant"; text: string }
  /** Streamed thinking; never stored, the final `reasoning` event is (#179). */
  | { type: "reasoning_delta"; text: string }
  | { type: "reasoning"; text: string }
  /**
   * An MCP tool call or one of the provider's own tools (shell command, file read).
   * An update with an empty `name` and a `null` input keeps those of the earlier event.
   */
  | { type: "tool"; id: string; name: string; input: unknown; status: "running" | "done" | "error"; output?: string }
  | { type: "file_change"; id: string; path: string; diff: string; status: string }
  | { type: "approval_request"; requestId: string; kind: "robot" | "command" | "file"; summary: string; detail: string }
  | { type: "approval_resolved"; requestId: string; decision: string }
  | { type: "turn_end"; reason: "done" | "interrupted" | "error"; error?: string }
  | { type: "status"; provider: AgentProviderId; ready: boolean; message?: string };

/** Events that are only sent, never stored in the chat log. */
export function isTransientEvent(e: AgentEvent): boolean {
  return e.type === "delta" || e.type === "reasoning_delta" || e.type === "status";
}

/** An image stored with a chat (`GET /chats/:id/images/:name`, #193). */
export interface ChatImage {
  name: string;
  mime: string;
}
/** An image sent with a message; `data` is base64. */
export interface ImageUpload {
  mime: string;
  data: string;
}
export const IMAGE_TYPES: readonly string[] = ["image/png", "image/jpeg", "image/webp"];
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** Images allowed in one message. */
export const MAX_IMAGES = 4;

/** A model the user can pick for a chat (#181). */
export interface AgentModel {
  id: string;
  label: string;
  description?: string;
  isDefault?: boolean;
}

/** An item of `GET /providers`. */
export interface ProviderInfo {
  id: AgentProviderId;
  label: string;
  installed: boolean;
  /** Version of the CLI that will be used, when known. */
  version: string | null;
  /** The CLI is installed but older than the app supports (#173). */
  needsUpdate: boolean;
  /** The app can install or update this CLI on one click (#173). */
  canInstall: boolean;
  /** An install/update started by the app is running. */
  installing: boolean;
  /** Message of the last failed install/update, cleared by the next attempt. */
  installError: string | null;
  signedIn: boolean;
  account: string | null;
  /** A sign-in started from the page is still waiting for the user. */
  loginPending: boolean;
  message: string | null;
  /** `false`: the agent cannot read images; absent when unknown (#193). */
  images?: boolean;
}

/** Result of starting a sign-in (#173): Codex returns a device code; others return nothing. */
export interface LoginStart {
  verificationUrl?: string;
  userCode?: string;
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
  /** Picked model id; `null` or absent = the agent's default (#181). */
  model?: string | null;
}

/** What an agent tool can ask of the open robot page (#189, #191). */
export type PageAction = "current_page" | "open_page" | "screenshot" | "git_setup" | "configure_wifi" | "robot_settings" | "twin_reload";

/** A robot action an agent outside the website (#180) waits for the user to allow. */
export interface ExternalApproval {
  requestId: string;
  /** The program that asks, e.g. "Claude Code". */
  agent: string;
  summary: string;
  /** The tool's arguments as JSON. */
  detail: string;
}

/** App → page, over `WS /api/agent/pages/:robotId`. `approvals`: everything that waits now (#180). */
export type AppToPage =
  | { type: "request"; id: string; action: PageAction; args: Record<string, unknown> }
  | { type: "approvals"; pending: ExternalApproval[] };

/** Page → app. `active`: this page was opened or focused; the last active page answers requests. */
export type PageToApp = { type: "active" } | { type: "reply"; id: string; result?: unknown; error?: string };

/** `GET /chats/:id`. */
export interface ChatDetail {
  chat: Chat;
  events: AgentEvent[];
}

/** Cuts `text` to `MAX_EVENT_TEXT` characters (for `output` and `diff` fields of events). */
export function cutEventText(text: string): string {
  return text.length > MAX_EVENT_TEXT ? text.slice(0, MAX_EVENT_TEXT) + "\n… (cut)" : text;
}
