// The interface every chat-panel provider (Codex, Claude) implements.
import type { AgentEvent, AgentProviderId, ApprovalDecision, Chat } from "@xrpcode/core";
import { HttpError } from "../../errors.js";

export interface ProviderStatus {
  installed: boolean;
  signedIn: boolean;
  account: string | null;
  message: string | null;
}

export interface AgentProvider {
  readonly id: AgentProviderId;
  readonly label: string;
  status(): Promise<ProviderStatus>;
  /**
   * Prepares the provider thread / session of `chat` and returns its id. A chat
   * that already has a `providerSession` is resumed; when that is impossible a
   * new one is created (the returned id differs, the bridge tells the user).
   */
  startChat(chat: Chat, cwd: string, instructions: string, mcpUrl: string): Promise<string>;
  /** Runs one turn; resolves when it ended. Events are emitted meanwhile, ending with `turn_end`. */
  send(chat: Chat, text: string, emit: (e: AgentEvent) => void): Promise<void>;
  interrupt(chat: Chat): Promise<void>;
  /** Answers one of the provider's own command / file approvals (unknown ids are ignored). */
  resolveApproval(requestId: string, decision: ApprovalDecision): Promise<void>;
  /** Called for provider-wide status changes (e.g. a sign-in finished). */
  onStatus(cb: (e: AgentEvent) => void): void;
  close(): Promise<void>;
}

/** The provider cannot work yet (not signed in, no API key). */
export class ProviderNotReady extends HttpError {
  constructor(message: string) {
    super(412, "provider_not_ready", message);
    this.name = "ProviderNotReady";
  }
}
