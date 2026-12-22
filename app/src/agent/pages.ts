// The robot pages open in the browser (#189): agent tools that read or change what the
// student sees send a request to the page over its WebSocket and wait for the reply.
import { randomUUID } from "node:crypto";
import type { AppToPage, ExternalApproval, PageAction, PageToApp } from "@xrpcode/core";
import { ToolError } from "./robots.js";

const NOT_OPEN = "The robot's page is not open. Ask the student to open the robot on the XRPCode website, on this computer.";
const NO_ANSWER = "The robot's page did not answer.";

/** The parts of a WebSocket the bridge uses (tests pass a fake). */
export interface PageSocket {
  send(data: string): void;
  on(event: "message", cb: (data: { toString(): string }) => void): unknown;
  on(event: "close", cb: () => void): unknown;
}

interface PendingRequest {
  socket: PageSocket;
  resolve(result: unknown): void;
  reject(error: Error): void;
}

export class PageBridge {
  /** Open pages per robot; the last one in the list was active last. */
  private readonly pages = new Map<string, PageSocket[]>();
  private readonly pending = new Map<string, PendingRequest>();
  /** What external agents wait for, per robot (#180); a page opened later shows it too. */
  private readonly approvals = new Map<string, ExternalApproval[]>();

  /** Registers a page that just opened its socket. */
  attach(robotId: string, socket: PageSocket): void {
    this.activate(robotId, socket);
    const waiting = this.approvals.get(robotId);
    if (waiting) this.sendApprovals(socket, waiting);
    socket.on("message", (data) => {
      let message: PageToApp;
      try {
        message = JSON.parse(data.toString()) as PageToApp;
      } catch {
        return;
      }
      if (message?.type === "active") this.activate(robotId, socket);
      else if (message?.type === "reply") this.reply(socket, message);
    });
    socket.on("close", () => {
      this.remove(robotId, socket);
      // The page is gone: whoever waits for its answer must not wait for the timeout.
      for (const request of [...this.pending.values()]) {
        if (request.socket === socket) request.reject(new ToolError(NOT_OPEN));
      }
    });
  }

  isOpen(robotId: string): boolean {
    return this.pages.has(robotId);
  }

  /** Shows a robot's waiting approvals on all of its pages (an empty list takes them away). */
  showApprovals(robotId: string, pending: ExternalApproval[]): void {
    if (pending.length > 0) this.approvals.set(robotId, pending);
    else this.approvals.delete(robotId);
    for (const socket of this.pages.get(robotId) ?? []) this.sendApprovals(socket, pending);
  }

  private sendApprovals(socket: PageSocket, pending: ExternalApproval[]): void {
    const message: AppToPage = { type: "approvals", pending };
    socket.send(JSON.stringify(message));
  }

  /** Asks the robot's last active page to do something; every failure is a `ToolError`. */
  request<T>(robotId: string, action: PageAction, args: Record<string, unknown> = {}, timeoutMs = 10_000): Promise<T> {
    const socket = this.pages.get(robotId)?.at(-1);
    if (!socket) return Promise.reject(new ToolError(NOT_OPEN));
    const id = randomUUID();
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => finish(() => reject(new ToolError(NO_ANSWER))), timeoutMs);
      const finish = (settle: () => void) => {
        clearTimeout(timer);
        this.pending.delete(id);
        settle();
      };
      this.pending.set(id, {
        socket,
        resolve: (result) => finish(() => resolve(result as T)),
        reject: (error) => finish(() => reject(error)),
      });
      const message: AppToPage = { type: "request", id, action, args };
      socket.send(JSON.stringify(message));
    });
  }

  private reply(socket: PageSocket, message: Extract<PageToApp, { type: "reply" }>): void {
    const request = this.pending.get(message.id);
    if (!request || request.socket !== socket) return;
    if (typeof message.error === "string") request.reject(new ToolError(message.error));
    else request.resolve(message.result);
  }

  /** Moves the page to the end of its robot's list. */
  private activate(robotId: string, socket: PageSocket): void {
    this.remove(robotId, socket);
    this.pages.set(robotId, [...(this.pages.get(robotId) ?? []), socket]);
  }

  private remove(robotId: string, socket: PageSocket): void {
    const rest = (this.pages.get(robotId) ?? []).filter((s) => s !== socket);
    if (rest.length > 0) this.pages.set(robotId, rest);
    else this.pages.delete(robotId);
  }
}
