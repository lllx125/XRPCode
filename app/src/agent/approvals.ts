// Asks the user before an agent moves the robot.
import { randomUUID } from "node:crypto";
import type { AgentEvent, ApprovalDecision, Chat } from "@xrpcode/core";
import { ToolError } from "./robots.js";

/** A pending approval times out (= declined) after this long. */
export const APPROVAL_TIMEOUT_MS = 10 * 60 * 1000;

/** The part of `ChatStore` the broker needs. */
export interface ChatPolicyStore {
  get(id: string): Promise<Chat>;
  update(id: string, patch: Partial<Pick<Chat, "policy">>): Promise<Chat>;
}

export interface ApprovalCall {
  name: string;
  /** The tool arguments; `robot` should already be a readable robot label. */
  args: Record<string, unknown>;
}

interface Pending {
  chatId: string;
  settle(decision: ApprovalDecision): void;
}

/** One-line description of a robot action for the approval card. */
function summarize(call: ApprovalCall): string {
  const robot = typeof call.args.robot === "string" ? call.args.robot : "the robot";
  switch (call.name) {
    case "run_program":
      return `Run ${String(call.args.path)} on ${robot}`;
    case "run_scratch":
      return `Run the test program ${String(call.args.path)} on ${robot}`;
    case "upload_files":
      return `Upload workspace files to ${robot}`;
    case "pull_files":
      return `Download files from ${robot} to the workspace`;
    case "connect":
      return `Connect to ${robot}${call.args.transport ? ` over ${String(call.args.transport)}` : ""}`;
    case "disconnect":
      return `Disconnect ${robot}`;
    case "switch_transport":
      return `Switch the connection of ${robot} to ${String(call.args.transport)}`;
    case "configure_wifi":
      return `Set up Wi-Fi "${String(call.args.ssid)}" on ${robot} and restart it`;
    case "robot_settings":
      return `Rename ${robot} to ${String(call.args.name)}`;
    case "twin_update":
      return `Update the motors and notes of ${robot}`;
    case "commit_and_push":
      return `Commit and push the project folder of ${robot}: "${String(call.args.message)}"`;
    case "exec_python":
      return `Run Python code on ${robot}`;
    default:
      return `${call.name} on ${robot}`;
  }
}

export class ApprovalBroker {
  private readonly pending = new Map<string, Pending>();
  private listener: ((chatId: string, event: AgentEvent) => void) | null = null;

  constructor(private readonly store: ChatPolicyStore) {}

  /**
   * The bridge stores and broadcasts what the broker emits: `approval_request`
   * when a decision is needed and `approval_resolved` once it was made.
   */
  onRequest(cb: (chatId: string, event: AgentEvent) => void): void {
    this.listener = cb;
  }

  /** True when `requestId` is a pending robot approval of this broker. */
  owns(requestId: string): boolean {
    return this.pending.has(requestId);
  }

  /** Resolves when the call may run; throws `ToolError` when the user declined. */
  async check(chatId: string | null, call: ApprovalCall): Promise<void> {
    // An external CLI shows its own permission prompts.
    if (chatId === null) return;
    let chat: Chat;
    try {
      chat = await this.store.get(chatId);
    } catch {
      throw new ToolError("Unknown chat");
    }
    if (chat.policy === "allow_robot_actions") return;

    const requestId = randomUUID();
    const decision = await new Promise<ApprovalDecision>((resolve) => {
      const timer = setTimeout(() => this.resolve(requestId, "decline"), APPROVAL_TIMEOUT_MS);
      this.pending.set(requestId, {
        chatId,
        settle: (d) => {
          clearTimeout(timer);
          resolve(d);
        },
      });
      this.listener?.(chatId, {
        type: "approval_request",
        requestId,
        kind: "robot",
        summary: summarize(call),
        detail: JSON.stringify(call.args, null, 2),
      });
    });
    if (decision === "decline") throw new ToolError("The user declined this action.");
  }

  /** Applies the user's decision; `accept_for_chat` also changes the chat's policy. */
  async resolve(requestId: string, decision: ApprovalDecision): Promise<void> {
    const p = this.pending.get(requestId);
    if (!p) return;
    this.pending.delete(requestId);
    if (decision === "accept_for_chat") {
      await this.store.update(p.chatId, { policy: "allow_robot_actions" });
    }
    this.listener?.(p.chatId, { type: "approval_resolved", requestId, decision });
    p.settle(decision);
  }
}
