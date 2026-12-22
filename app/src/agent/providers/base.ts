// The interface every chat-panel provider (Codex, Claude) implements.
import type { AgentEvent, AgentModel, ApprovalDecision, Chat, LoginStart, ProviderId, ProviderInfo } from "@xrpcode/core";
import { HttpError } from "../../errors.js";

/** An image of the user's message, already stored on disk (#193). */
export interface LocalImage {
  path: string;
  mime: string;
}

export interface AgentProvider {
  readonly id: ProviderId;
  readonly label: string;
  /** Everything the setup page shows (`GET /providers`); must not throw. */
  status(): Promise<ProviderInfo>;
  /**
   * Optional one-click install / update of the CLI (#173). Starts the job and
   * resolves when it ended; failures are kept for `status().installError`
   * (the promise never rejects). Providers without it cannot be installed.
   */
  install?(): Promise<void>;
  /**
   * Optional sign-in started from the page (#173). Codex returns a device code
   * (`{verificationUrl, userCode}`) or accepts `{apiKey}`; others return `{}`.
   */
  login?(opts?: { apiKey?: string }): Promise<LoginStart>;
  /** Optional: abandons a sign-in started with `login`. */
  cancelLogin?(): void | Promise<void>;
  /**
   * Prepares the provider thread / session of `chat` and returns its id. A chat
   * that already has a `providerSession` is resumed; when that is impossible a
   * new one is created (the returned id differs, the bridge tells the user).
   */
  startChat(chat: Chat, cwd: string, instructions: string, mcpUrl: string): Promise<string>;
  /** Runs one turn; resolves when it ended. Events are emitted meanwhile, ending with `turn_end`. Uses `chat.model`. */
  send(chat: Chat, text: string, emit: (e: AgentEvent) => void, images?: LocalImage[]): Promise<void>;
  /** Models the user can pick; `[]` when the provider cannot tell (#181). */
  models?(): Promise<AgentModel[]>;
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
