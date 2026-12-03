/**
 * Agent chat types shared by the local app and the website
 * (owned by Agent, see `specs/agent.md` → "core/src/agent/types.ts").
 *
 * Stub created by Connection (issue #34) so `core/src/index.ts` compiles;
 * Agent owns and completes this file.
 */

export type AgentProviderId = "codex" | "claude";

/** Events sent to the browser and stored in the chat log (`output`/`diff` cut to 16 KB). */
export type AgentEvent =
  | { type: "user"; text: string }
  | { type: "delta"; text: string }
  | { type: "assistant"; text: string }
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
  providerSession: string | null;
  policy: "ask" | "allow_robot_actions";
  allowedTools: string[];
}
