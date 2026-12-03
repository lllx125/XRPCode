// One chat: the event list (messages, tool calls, file changes, approvals) plus the input box.
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { AgentEvent, ApprovalDecision } from "@xrpcode/core";
import { subpageHref } from "@/site/routes";
import { agentClient } from "./agent-client";

/** What the view shows: stored events + live deltas + whether a turn is running. */
interface ViewState {
  events: AgentEvent[];
  /** Streaming assistant text of the turn in progress ("" when none). */
  live: string;
  running: boolean;
  /** requestId -> decision, for approval cards already answered. */
  resolved: Record<string, string>;
}

const EMPTY: ViewState = { events: [], live: "", running: false, resolved: {} };

/** Folds one event into the view state. */
export function reduce(s: ViewState, e: AgentEvent): ViewState {
  switch (e.type) {
    case "delta":
      return { ...s, live: s.live + e.text, running: true };
    case "assistant":
      // The final message replaces the streamed deltas.
      return { ...s, live: "", events: [...s.events, e], running: true };
    case "user":
      return { ...s, events: [...s.events, e], running: true };
    case "tool":
    case "file_change": {
      // Updates of a known id replace the card in place.
      const i = s.events.findIndex((x) => x.type === e.type && (x as { id: string }).id === e.id);
      const events = i >= 0 ? s.events.map((x, j) => (j === i ? e : x)) : [...s.events, e];
      return { ...s, events };
    }
    case "approval_resolved":
      return { ...s, resolved: { ...s.resolved, [e.requestId]: e.decision } };
    case "turn_end":
      return { ...s, live: "", running: false, events: [...s.events, e] };
    default:
      return { ...s, events: [...s.events, e] };
  }
}

export function ChatView({ slug, chatId }: { slug: string; chatId: string }) {
  const [state, setState] = useState<ViewState>(EMPTY);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  // Load history, then follow the live socket. A reconnect replays the running turn, so the
  // history is reloaded first on every (re)open to avoid duplicates.
  useEffect(() => {
    let alive = true;
    setState(EMPTY);
    const reload = () => {
      agentClient.chat(chatId).then(
        (d) => alive && setState({ ...EMPTY, events: d.events }),
        (e: Error) => alive && setError(e.message),
      );
    };
    const unsubscribe = agentClient.subscribe(chatId, (e) => alive && setState((s) => reduce(s, e)), reload);
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [chatId]);

  useEffect(() => bottom.current?.scrollIntoView?.({ block: "end" }), [state.events.length, state.live]);

  const send = async () => {
    const t = text.trim();
    if (!t) return;
    setText("");
    setError(null);
    try {
      await agentClient.send(chatId, t);
    } catch (e) {
      setError((e as Error).message);
      setText(t);
    }
  };
  const guard = (p: Promise<void>) => p.catch((e: Error) => setError(e.message));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {state.events.map((e, i) => (
          <EventCard key={i} slug={slug} e={e} resolved={state.resolved} onResolve={(id, d) => guard(agentClient.resolve(id, d))} />
        ))}
        {state.live && (
          <div className="prose max-w-none opacity-80">
            <Markdown remarkPlugins={[remarkGfm]}>{state.live}</Markdown>
          </div>
        )}
        <div ref={bottom} />
      </div>
      {error && <p role="alert" className="px-3 text-red-600">{error}</p>}
      <form
        className="flex gap-2 border-t p-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <textarea
          aria-label="Message"
          className="flex-1 resize-none rounded border px-2 py-1"
          rows={2}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
        />
        {state.running ? (
          <button type="button" className="rounded border px-3" onClick={() => guard(agentClient.interrupt(chatId))}>
            Stop
          </button>
        ) : (
          <button className="rounded border px-3" disabled={!text.trim()}>
            Send
          </button>
        )}
      </form>
    </div>
  );
}

function EventCard({ slug, e, resolved, onResolve }: { slug: string; e: AgentEvent; resolved: Record<string, string>; onResolve(id: string, d: ApprovalDecision): void }) {
  switch (e.type) {
    case "user":
      return <div className="ml-auto max-w-[85%] whitespace-pre-wrap rounded bg-blue-100 p-2 dark:bg-blue-900">{e.text}</div>;
    case "assistant":
      return (
        <div className="prose max-w-none">
          <Markdown remarkPlugins={[remarkGfm]}>{e.text}</Markdown>
        </div>
      );
    case "tool":
      return (
        <details className="rounded border p-2 text-sm">
          <summary>
            {e.name} <span className="text-gray-500">({e.status})</span>
          </summary>
          <pre className="overflow-x-auto">{JSON.stringify(e.input, null, 2)}</pre>
          {e.output && <pre className="overflow-x-auto">{e.output}</pre>}
        </details>
      );
    case "file_change":
      return (
        <details className="rounded border p-2 text-sm">
          <summary>
            <Link className="text-blue-600 underline" to={`${subpageHref(slug, "code")}?open=${encodeURIComponent(e.path)}`}>
              {e.path}
            </Link>{" "}
            <span className="text-gray-500">({e.status})</span>
          </summary>
          <pre className="overflow-x-auto">{e.diff}</pre>
        </details>
      );
    case "approval_request": {
      const done = resolved[e.requestId];
      return (
        <div className="space-y-1 rounded border border-yellow-500 p-2">
          <div className="font-semibold">{e.summary}</div>
          {e.detail && <pre className="overflow-x-auto text-sm">{e.detail}</pre>}
          {done ? (
            <div className="text-sm text-gray-600">{done === "decline" ? "Declined" : "Allowed"}</div>
          ) : (
            <div className="flex gap-2">
              <button className="rounded border px-2" onClick={() => onResolve(e.requestId, "accept")}>
                Allow
              </button>
              <button className="rounded border px-2" onClick={() => onResolve(e.requestId, "accept_for_chat")}>
                Allow for this chat
              </button>
              <button className="rounded border px-2" onClick={() => onResolve(e.requestId, "decline")}>
                Decline
              </button>
            </div>
          )}
        </div>
      );
    }
    case "turn_end":
      return e.reason === "error" ? <div role="alert" className="text-red-600">{e.error ?? "The turn failed."}</div> : e.reason === "interrupted" ? <div className="text-sm text-gray-500">Stopped.</div> : null;
    case "status":
      return e.ready ? null : <div className="text-sm text-gray-500">{e.message ?? `${e.provider} is not ready`}</div>;
    default:
      return null;
  }
}
