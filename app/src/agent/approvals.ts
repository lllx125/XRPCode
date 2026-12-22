// Asks the user before an agent moves the robot.
import { randomUUID } from "node:crypto";
import type { AgentEvent, ApprovalDecision, Chat, ExternalApproval } from "@xrpcode/core";
import { ToolError } from "./robots.js";

/** A pending approval times out (= declined) after this long. */
export const APPROVAL_TIMEOUT_MS = 10 * 60 * 1000;
/** How long an external agent's call waits for the robot's page to be opened (#180). */
export const NO_PAGE_TIMEOUT_MS = 60 * 1000;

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

/** Where the questions of external agents are shown: the open robot pages. */
export interface ApprovalPages {
  isOpen(robotId: string): boolean;
  showApprovals(robotId: string, pending: ExternalApproval[]): void;
}

/** An agent outside the website: the user's own Claude Code, Codex or Antigravity (#180). */
export interface ExternalCaller {
  robotId: string;
  /** Shown to the user, e.g. "Claude Code". */
  agent: string;
  /** Aborted when the agent gave up on the call. */
  signal?: AbortSignal;
}

interface Pending {
  /** `null` for an external agent, which has no chat here. */
  chatId: string | null;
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

  /** What external agents wait for, per robot. */
  private readonly external = new Map<string, ExternalApproval[]>();

  constructor(
    private readonly store: ChatPolicyStore,
    private readonly pages: ApprovalPages = { isOpen: () => false, showApprovals: () => undefined },
  ) {}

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

  /** Resolves when the chat's call may run; throws `ToolError` when the user declined. */
  async check(chatId: string, call: ApprovalCall): Promise<void> {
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

  /**
   * The same for an agent outside the website (#180): the robot's page shows the question. With
   * no page open the call is declined after a minute; a call the agent gave up on is withdrawn,
   * so a late "Allow" can never move the robot.
   */
  async checkExternal(caller: ExternalCaller, call: ApprovalCall): Promise<void> {
    const { robotId, agent, signal } = caller;
    const requestId = randomUUID();
    let reason = "The user declined this action.";
    const decline = (why: string) => {
      reason = why;
      void this.resolve(requestId, "decline");
    };
    const cancelled = () => decline("The call was cancelled.");
    if (signal?.aborted) throw new ToolError("The call was cancelled.");

    const decision = await new Promise<ApprovalDecision>((resolve) => {
      const noPage = setTimeout(() => {
        if (!this.pages.isOpen(robotId)) {
          decline("Nobody could answer: the robot's page is not open. Ask the student to open the robot on the XRPCode website, on this computer, then try again.");
        }
      }, NO_PAGE_TIMEOUT_MS);
      const timer = setTimeout(() => decline("The user did not answer."), APPROVAL_TIMEOUT_MS);
      signal?.addEventListener("abort", cancelled, { once: true });
      this.pending.set(requestId, {
        chatId: null,
        settle: (d) => {
          clearTimeout(noPage);
          clearTimeout(timer);
          signal?.removeEventListener("abort", cancelled);
          this.setExternal(robotId, (list) => list.filter((a) => a.requestId !== requestId));
          resolve(d);
        },
      });
      const approval = { requestId, agent, summary: summarize(call), detail: JSON.stringify(call.args, null, 2) };
      this.setExternal(robotId, (list) => [...list, approval]);
    });
    if (decision === "decline") throw new ToolError(reason);
  }

  /** Changes a robot's list of waiting questions and shows it on its pages. */
  private setExternal(robotId: string, change: (list: ExternalApproval[]) => ExternalApproval[]): void {
    const list = change(this.external.get(robotId) ?? []);
    if (list.length > 0) this.external.set(robotId, list);
    else this.external.delete(robotId);
    this.pages.showApprovals(robotId, list);
  }

  /** Applies the user's decision; `accept_for_chat` also changes the chat's policy. */
  async resolve(requestId: string, decision: ApprovalDecision): Promise<void> {
    const p = this.pending.get(requestId);
    if (!p) return;
    this.pending.delete(requestId);
    if (p.chatId !== null) {
      if (decision === "accept_for_chat") await this.store.update(p.chatId, { policy: "allow_robot_actions" });
      this.listener?.(p.chatId, { type: "approval_resolved", requestId, decision });
    }
    p.settle(decision);
  }
}
