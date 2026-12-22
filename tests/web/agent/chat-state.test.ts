import { describe, expect, it } from "vitest";
import type { AgentEvent } from "@xrpcode/core";
import { EMPTY, formatDuration, groupSteps, loadHistory, pendingApproval, reduce, turnsOf } from "@/agent/chat-state";

const fold = (events: AgentEvent[]) => events.reduce(reduce, EMPTY);
const tool = (id: string, status = "done"): AgentEvent => ({ type: "tool", id, name: "ls", input: { a: 1 }, status });

describe("reduce", () => {
  it("replaces streamed text and thinking with the final events", () => {
    let s = fold([{ type: "user", text: "q" }, { type: "reasoning_delta", text: "hm" }, { type: "delta", text: "He" }]);
    expect(s).toMatchObject({ thinking: "hm", live: "He", running: true });
    s = [{ type: "reasoning", text: "hmm" }, { type: "assistant", text: "Hello" }].reduce((a, e) => reduce(a, e as AgentEvent), s);
    expect(s).toMatchObject({ thinking: "", live: "" });
    expect(reduce(s, { type: "turn_end", reason: "done" }).running).toBe(false);
  });

  it("merges a tool result into its call", () => {
    const s = fold([{ ...tool("t", "running"), at: 1 } as AgentEvent, { type: "tool", id: "t", name: "", input: null, status: "done", output: "x", at: 2 }]);
    expect(s.events).toEqual([{ type: "tool", id: "t", name: "ls", input: { a: 1 }, status: "done", output: "x", at: 1 }]);
  });

  it("ignores replayed events", () => {
    const history: AgentEvent[] = [{ type: "user", text: "q", at: 1 }, { type: "assistant", text: "a", at: 2 }];
    const s = history.reduce(reduce, loadHistory(history));
    expect(s.events).toHaveLength(2);
    expect(s.running).toBe(true);
  });
});

describe("turnsOf", () => {
  it("splits the work log from the answer and takes the times", () => {
    const turns = turnsOf(
      fold([
        { type: "user", text: "one", at: 1000 },
        { type: "assistant", text: "Let me look", at: 2000 },
        tool("a"),
        { type: "assistant", text: "Answer", at: 3000 },
        { type: "turn_end", reason: "done", at: 4000 },
        { type: "user", text: "two", at: 5000 },
      ]),
    );
    expect(turns).toHaveLength(2);
    expect(turns[0]).toMatchObject({ answer: "Answer", running: false, startedAt: 1000, endedAt: 4000 });
    expect(turns[0]!.steps.map((e) => e.type)).toEqual(["assistant", "tool"]);
    expect(turns[1]).toMatchObject({ answer: null, running: true, steps: [] });
  });
});

it("groupSteps joins adjacent tool calls", () => {
  const rows = groupSteps([tool("a"), tool("b"), tool("c"), { type: "reasoning", text: "x" }, tool("d")]);
  expect(rows.map((r) => (r.kind === "group" ? r.tools.length : r.step.type))).toEqual([3, "reasoning", "tool"]);
});

it("pendingApproval is true until the card is answered or the turn ends", () => {
  const asked = fold([{ type: "user", text: "q" }, { type: "approval_request", requestId: "r", kind: "robot", summary: "Run", detail: "" }]);
  expect(pendingApproval(asked)).toBe(true);
  expect(pendingApproval(reduce(asked, { type: "approval_resolved", requestId: "r", decision: "accept" }))).toBe(false);
  expect(pendingApproval(reduce(asked, { type: "turn_end", reason: "interrupted" }))).toBe(false);
});

it("formatDuration", () => {
  expect([4400, 244_000, 3_720_000, -5].map(formatDuration)).toEqual(["4s", "4m 4s", "1h 2m", "0s"]);
});
