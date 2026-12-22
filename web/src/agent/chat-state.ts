// Turns the event stream of a chat into what the page shows (specs/agent.md -> "chat-state.ts").
// Pure functions, no React.
import type { AgentEvent } from "@xrpcode/core";

export type UserEvent = Extract<AgentEvent, { type: "user" }>;
export type ToolEvent = Extract<AgentEvent, { type: "tool" }>;
export type ApprovalEvent = Extract<AgentEvent, { type: "approval_request" }>;
export type TurnEndEvent = Extract<AgentEvent, { type: "turn_end" }>;

/** Everything received so far: finished events plus the text that is still streaming. */
export interface ViewState {
  events: AgentEvent[];
  /** Streaming answer text ("" when none). */
  live: string;
  /** Streaming thinking text ("" when none). */
  thinking: string;
  running: boolean;
  /** requestId -> decision, for approval cards already answered. */
  resolved: Record<string, string>;
}

export const EMPTY: ViewState = { events: [], live: "", thinking: "", running: false, resolved: {} };

/** Folds one event into the view state. */
export function reduce(s: ViewState, e: AgentEvent): ViewState {
  switch (e.type) {
    case "delta":
      return { ...s, live: s.live + e.text, running: true };
    case "reasoning_delta":
      return { ...s, thinking: s.thinking + e.text, running: true };
    case "assistant":
      // The final message replaces the streamed deltas.
      return { ...s, live: "", running: true, events: add(s.events, e) };
    case "reasoning":
      return { ...s, thinking: "", running: true, events: add(s.events, e) };
    case "user":
      return { ...s, live: "", thinking: "", running: true, events: add(s.events, e) };
    case "tool":
    case "file_change":
      return { ...s, events: upsert(s.events, e) };
    case "approval_resolved":
      return { ...s, resolved: { ...s.resolved, [e.requestId]: e.decision } };
    case "turn_end":
      return { ...s, live: "", thinking: "", running: false, events: add(s.events, e) };
    default:
      return { ...s, events: add(s.events, e) };
  }
}

/** Appends an event, unless it is a replayed one (`at` identifies an event). */
function add(events: AgentEvent[], e: AgentEvent): AgentEvent[] {
  if (e.at !== undefined && events.some((x) => x.at === e.at)) return events;
  return [...events, e];
}

/** Updates the step with the same id in the current turn, or appends a new one. */
function upsert(events: AgentEvent[], e: Extract<AgentEvent, { id: string }>): AgentEvent[] {
  const i = events.findIndex((x) => x.type === e.type && x.id === e.id);
  const old = events[i];
  if (!old) return [...events, e];
  // Results may come without the name and input of the call they belong to.
  const merged: AgentEvent =
    e.type === "tool" && old.type === "tool" ? { ...e, name: e.name || old.name, input: e.input ?? old.input, at: old.at } : { ...e, at: old.at };
  return events.map((x, j) => (j === i ? merged : x));
}

/** State from the stored log. A turn that still runs is replayed by the socket afterwards. */
export function loadHistory(events: AgentEvent[]): ViewState {
  return { ...events.reduce(reduce, EMPTY), live: "", thinking: "", running: false };
}

/** One user message and everything the agent did for it. */
export interface Turn {
  /** `null` for events before the first message. */
  user: UserEvent | null;
  /** The work log: thoughts, tool calls, file changes, approvals and in-between texts. */
  steps: AgentEvent[];
  /** The final answer (assistant text with no step after it). */
  answer: string | null;
  end: TurnEndEvent | null;
  running: boolean;
  startedAt?: number;
  endedAt?: number;
}

export function turnsOf(state: ViewState): Turn[] {
  const turns: Turn[] = [];
  for (const e of state.events) {
    if (e.type === "status") continue; // about the agent, not about a turn
    if (e.type === "user" || turns.length === 0) {
      turns.push({ user: null, steps: [], answer: null, end: null, running: false, startedAt: e.at });
    }
    const turn = turns[turns.length - 1]!;
    if (e.type === "user") turn.user = e;
    else if (e.type === "turn_end") {
      turn.end = e;
      turn.endedAt = e.at;
    } else turn.steps.push(e);
  }
  for (const turn of turns) {
    const last = turn.steps[turn.steps.length - 1];
    if (last?.type === "assistant") {
      turn.steps.pop();
      turn.answer = last.text;
    }
  }
  const last = turns[turns.length - 1];
  if (last && state.running) last.running = true;
  return turns;
}

/** A row of the work log: one step, or adjacent tool calls shown as "Used 3 tools". */
export type StepRow = { kind: "step"; step: AgentEvent } | { kind: "group"; tools: ToolEvent[] };

export function groupSteps(steps: AgentEvent[]): StepRow[] {
  const rows: StepRow[] = [];
  for (const step of steps) {
    const last = rows[rows.length - 1];
    if (step.type === "tool" && last?.kind === "group") last.tools.push(step);
    else if (step.type === "tool" && last?.kind === "step" && last.step.type === "tool") rows[rows.length - 1] = { kind: "group", tools: [last.step, step] };
    else rows.push({ kind: "step", step });
  }
  return rows;
}

/** The running turn waits for the user's answer to an approval card. */
export function pendingApproval(state: ViewState): boolean {
  const last = state.running ? turnsOf(state).pop() : undefined;
  return !!last?.steps.some((e) => e.type === "approval_request" && !state.resolved[e.requestId]);
}

/** "4s", "4m 4s", "1h 2m". */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}
