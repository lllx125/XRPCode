import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentEvent, Chat } from "@xrpcode/core";
import { ApprovalBroker, APPROVAL_TIMEOUT_MS } from "../../../app/src/agent/approvals";
import { ToolError } from "../../../app/src/agent/robots";

/** In-memory chat policy store. */
function makeStore() {
  const chat = { id: "c1", policy: "ask" } as Chat;
  return {
    chat,
    get: async () => chat,
    update: async (_id: string, patch: Partial<Chat>) => Object.assign(chat, patch),
  };
}

function setup() {
  const store = makeStore();
  const broker = new ApprovalBroker(store);
  const events: AgentEvent[] = [];
  broker.onRequest((_chat, e) => events.push(e));
  const request = () => events.find((e) => e.type === "approval_request") as Extract<AgentEvent, { type: "approval_request" }>;
  return { store, broker, events, request };
}

const call = { name: "run_program", args: { path: "/main.py" } };
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("ApprovalBroker", () => {
  it("lets external CLI calls (no chat id) through", async () => {
    const { broker, events } = setup();
    await broker.check(null, call);
    expect(events).toEqual([]);
  });

  it("asks in an `ask` chat and runs after accept", async () => {
    const { broker, request } = setup();
    const done = broker.check("c1", call);
    await tick();
    expect(request()).toMatchObject({ kind: "robot" });
    await broker.resolve(request().requestId, "accept");
    await expect(done).resolves.toBeUndefined();
  });

  it("throws a ToolError when declined", async () => {
    const { broker, request } = setup();
    const done = broker.check("c1", call);
    await tick();
    await broker.resolve(request().requestId, "decline");
    await expect(done).rejects.toBeInstanceOf(ToolError);
  });

  it("accept_for_chat changes the policy so the next call needs no approval", async () => {
    const { broker, request, store, events } = setup();
    const done = broker.check("c1", call);
    await tick();
    await broker.resolve(request().requestId, "accept_for_chat");
    await done;
    expect(store.chat.policy).toBe("allow_robot_actions");
    const n = events.length;
    await broker.check("c1", call);
    expect(events.length).toBe(n);
    expect(events.some((e) => e.type === "approval_resolved")).toBe(true);
  });

  describe("timeout", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("declines after the timeout", async () => {
      const { broker } = setup();
      const done = broker.check("c1", call);
      const assertion = expect(done).rejects.toBeInstanceOf(ToolError);
      await vi.advanceTimersByTimeAsync(APPROVAL_TIMEOUT_MS + 1);
      await assertion;
    });
  });
});
