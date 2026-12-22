import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentEvent, Chat, ExternalApproval } from "@xrpcode/core";
import { ApprovalBroker, APPROVAL_TIMEOUT_MS, NO_PAGE_TIMEOUT_MS } from "../../../app/src/agent/approvals";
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

  // An agent outside the website: the robot's page asks (#180).
  describe("external agents", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    function external(open: boolean) {
      const pages = { open, shown: [] as ExternalApproval[], isOpen: () => pages.open, showApprovals: (_id: string, p: ExternalApproval[]) => void (pages.shown = p) };
      const broker = new ApprovalBroker(makeStore(), pages);
      const cancel = new AbortController();
      const done = broker.checkExternal({ robotId: "r1", agent: "Claude Code", signal: cancel.signal }, call);
      done.catch(() => undefined);
      return { pages, broker, done, cancel };
    }

    it("asks on the page and runs after accept", async () => {
      const { pages, broker, done } = external(true);
      expect(pages.shown).toMatchObject([{ agent: "Claude Code", summary: expect.stringContaining("/main.py") }]);
      await broker.resolve(pages.shown[0].requestId, "accept");
      await expect(done).resolves.toBeUndefined();
      expect(pages.shown).toEqual([]);
    });

    it("declines after a minute without a page, but keeps waiting on an open one", async () => {
      const closed = external(false);
      await vi.advanceTimersByTimeAsync(NO_PAGE_TIMEOUT_MS + 1);
      await expect(closed.done).rejects.toThrow(/page is not open/);

      const opened = external(false);
      opened.pages.open = true;
      await vi.advanceTimersByTimeAsync(NO_PAGE_TIMEOUT_MS + 1);
      expect(opened.pages.shown).toHaveLength(1);
      await opened.broker.resolve(opened.pages.shown[0].requestId, "decline");
      await expect(opened.done).rejects.toThrow(/declined/);
    });

    it("withdraws the question when the agent gives up", async () => {
      const { pages, broker, done, cancel } = external(true);
      const { requestId } = pages.shown[0];
      cancel.abort();
      await expect(done).rejects.toThrow(/cancelled/);
      expect(pages.shown).toEqual([]);
      await broker.resolve(requestId, "accept"); // too late: nothing happens
    });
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
