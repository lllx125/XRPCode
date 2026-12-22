import { describe, expect, it, vi } from "vitest";
import { PageBridge } from "../../../app/src/agent/pages";

const ID = "00000000000a1b2c";

/** A fake page socket: records what was sent and lets the test speak for the page. */
function page() {
  const cbs: Record<string, (d?: any) => void> = {};
  const sent: any[] = [];
  return {
    sent,
    socket: { send: (d: string) => void sent.push(JSON.parse(d)), on: (e: string, cb: any) => (cbs[e] = cb) },
    say: (m: unknown) => cbs.message(typeof m === "string" ? m : JSON.stringify(m)),
    close: () => cbs.close(),
  };
}

describe("PageBridge (#189)", () => {
  it("asks the last active page and returns its reply", async () => {
    const bridge = new PageBridge();
    const [a, b] = [page(), page()];
    bridge.attach(ID, a.socket);
    bridge.attach(ID, b.socket);
    a.say({ type: "active" });
    const reply = bridge.request(ID, "current_page");
    expect(b.sent).toEqual([]);
    a.say("not json");
    a.say({ type: "reply", id: "other", result: 0 });
    b.say({ type: "reply", id: a.sent[0].id, result: 0 }); // not the page that was asked
    a.say({ type: "reply", id: a.sent[0].id, result: 42 });
    expect(await reply).toBe(42);
  });

  it("shows waiting approvals on every page, also one opened later (#180)", () => {
    const bridge = new PageBridge();
    const [a, b, c] = [page(), page(), page()];
    const pending = [{ requestId: "q", agent: "Codex", summary: "s", detail: "{}" }];
    bridge.attach(ID, a.socket);
    bridge.showApprovals(ID, pending);
    bridge.attach(ID, b.socket);
    bridge.showApprovals(ID, []);
    bridge.attach(ID, c.socket);
    const messages = [{ type: "approvals", pending }, { type: "approvals", pending: [] }];
    expect([a.sent, b.sent, c.sent]).toEqual([messages, messages, []]);
  });

  it("turns errors, silence and closed pages into tool errors", async () => {
    vi.useFakeTimers();
    const bridge = new PageBridge();
    await expect(bridge.request(ID, "current_page")).rejects.toThrow(/not open/);
    const p = page();
    bridge.attach(ID, p.socket);
    const failed = bridge.request(ID, "screenshot");
    p.say({ type: "reply", id: p.sent[0].id, error: "no canvas" });
    await expect(failed).rejects.toThrow("no canvas");
    const silent = expect(bridge.request(ID, "screenshot", {}, 500)).rejects.toThrow(/did not answer/);
    await vi.advanceTimersByTimeAsync(500);
    await silent;
    const closed = bridge.request(ID, "screenshot");
    p.close();
    await expect(closed).rejects.toThrow(/not open/);
    expect(bridge.isOpen(ID)).toBe(false);
    vi.useRealTimers();
  });
});
