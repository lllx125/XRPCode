// One chat: the event list (messages, tool calls, file changes, approvals) plus the input box.
import { useEffect, useRef, useState } from "react";
import { ArrowUp, Check, FileDiff, ShieldQuestion, Square, Wrench } from "lucide-react";
import { Link } from "react-router";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { AgentEvent, ApprovalDecision, Chat } from "@xrpcode/core";
import { useTranslation } from "@/site/i18n";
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

/** Markdown typography (no typography plugin): headings, lists, inline code, code blocks, tables. */
const MD =
  "max-w-none break-words leading-relaxed text-fg [&_a]:text-brand [&_a]:underline [&_a]:underline-offset-2 " +
  "[&_h1]:mb-2 [&_h1]:mt-4 [&_h1]:text-xl [&_h1]:font-semibold [&_h2]:mb-2 [&_h2]:mt-4 [&_h2]:text-lg [&_h2]:font-semibold " +
  "[&_h3]:mb-1 [&_h3]:mt-3 [&_h3]:font-semibold [&_p]:my-2 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-6 " +
  "[&_li]:my-1 [&_blockquote]:border-l-2 [&_blockquote]:border-line [&_blockquote]:pl-3 [&_blockquote]:text-muted " +
  "[&_:not(pre)>code]:rounded-md [&_:not(pre)>code]:bg-surface-2 [&_:not(pre)>code]:px-1.5 [&_:not(pre)>code]:py-0.5 [&_:not(pre)>code]:font-mono [&_:not(pre)>code]:text-[0.85em] " +
  "[&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-xl [&_pre]:border [&_pre]:border-line [&_pre]:bg-surface-2 [&_pre]:p-3 [&_pre]:font-mono [&_pre]:text-sm " +
  "[&_table]:my-3 [&_table]:w-full [&_table]:text-sm [&_th]:border [&_th]:border-line [&_th]:bg-surface-2 [&_th]:px-2 [&_th]:py-1 [&_td]:border [&_td]:border-line [&_td]:px-2 [&_td]:py-1";

/** Compact tool/file-change card shell; the summary row holds an icon, title and status chip. */
const TOOL_CARD = "card group overflow-hidden text-sm [&_pre]:m-0 [&_pre]:overflow-x-auto [&_pre]:border-t [&_pre]:border-line [&_pre]:bg-surface-2 [&_pre]:p-3 [&_pre]:font-mono [&_pre]:text-xs";
const TOOL_SUMMARY = "flex cursor-pointer list-none items-center gap-2 px-3 py-2 hover:bg-surface-2 [&::-webkit-details-marker]:hidden";

/** Chip color for a tool/file status string. */
function statusChip(status: string): string {
  if (/fail|error|declin/i.test(status)) return "chip chip-danger";
  if (/complet|done|success|applied/i.test(status)) return "chip chip-success";
  return "chip chip-brand";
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

const DEFAULT_TITLE = "New chat";

/** Renames a still-untitled chat from its first user message, matching ChatStore.append (#192). */
export function applyFirstMessageTitle(chat: Chat, text: string): Chat {
  if (chat.title && chat.title !== DEFAULT_TITLE) return chat;
  const next = text.replace(/\s+/g, " ").trim().slice(0, 60);
  return next ? { ...chat, title: next } : chat;
}

export function ChatView({ slug, chatId, onUserMessage }: { slug: string; chatId: string; onUserMessage?: (text: string) => void }) {
  const { t } = useTranslation();
  const [state, setState] = useState<ViewState>(EMPTY);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const onUserMessageRef = useRef(onUserMessage);
  onUserMessageRef.current = onUserMessage;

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
    const unsubscribe = agentClient.subscribe(
      chatId,
      (e) => {
        if (!alive) return;
        setState((s) => reduce(s, e));
        if (e.type === "user") onUserMessageRef.current?.(e.text);
      },
      reload,
    );
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [chatId]);

  // Block body on purpose (#174): `scrollIntoView` returns a Promise in current Chrome, and an
  // effect that returns anything but a cleanup function crashes React when the view unmounts.
  useEffect(() => {
    void bottom.current?.scrollIntoView?.({ block: "end" });
  }, [state.events.length, state.live]);

  const send = async () => {
    const message = text.trim();
    if (!message) return;
    setText("");
    setError(null);
    try {
      await agentClient.send(chatId, message);
      onUserMessageRef.current?.(message);
    } catch (e) {
      setError((e as Error).message);
      setText(message);
    }
  };
  const guard = (p: Promise<void>) => p.catch((e: Error) => setError(e.message));

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Centered message column */}
      <div className="flex-1 overflow-y-auto px-4 py-6">
        <div className="mx-auto max-w-3xl space-y-4">
        {state.events.map((e, i) => (
          <EventCard key={i} slug={slug} e={e} resolved={state.resolved} onResolve={(id, d) => guard(agentClient.resolve(id, d))} />
        ))}
        {state.live && (
          <div className={`${MD} opacity-80`}>
            <Markdown remarkPlugins={[remarkGfm]}>{state.live}</Markdown>
          </div>
        )}
        <div ref={bottom} />
        </div>
      </div>
      {error && <p role="alert" className="banner banner-danger mx-auto mb-2 w-full max-w-3xl">{error}</p>}
      {/* Floating rounded composer */}
      <form
        className="mx-auto mb-4 flex w-full max-w-3xl items-end gap-2 rounded-2xl border border-line bg-surface p-2 shadow-soft focus-within:border-brand"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <textarea
          aria-label={t("xrpcode.agent.message", "Message")}
          className="max-h-40 flex-1 resize-none bg-transparent px-2 py-1.5 text-fg outline-none placeholder:text-muted"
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
          <button type="button" className="btn btn-secondary h-9 shrink-0 rounded-full" onClick={() => guard(agentClient.interrupt(chatId))}>
            <Square size={14} aria-hidden="true" />
            {t("xrpcode.agent.stop", "Stop")}
          </button>
        ) : (
          <button className="btn btn-primary h-9 shrink-0 rounded-full" disabled={!text.trim()}>
            <ArrowUp size={16} aria-hidden="true" />
            {t("xrpcode.agent.send", "Send")}
          </button>
        )}
      </form>
    </div>
  );
}

function EventCard({ slug, e, resolved, onResolve }: { slug: string; e: AgentEvent; resolved: Record<string, string>; onResolve(id: string, d: ApprovalDecision): void }) {
  const { t } = useTranslation();
  switch (e.type) {
    case "user":
      return <div className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-brand-soft px-4 py-2.5 text-fg">{e.text}</div>;
    case "assistant":
      return (
        <div className={MD}>
          <Markdown remarkPlugins={[remarkGfm]}>{e.text}</Markdown>
        </div>
      );
    case "tool":
      return (
        <details className={TOOL_CARD}>
          <summary className={TOOL_SUMMARY}>
            <Wrench size={14} aria-hidden="true" className="text-muted" />
            <span className="font-medium text-fg">{e.name}</span>{" "}
            <span className={`${statusChip(e.status)} ml-auto`}>({e.status})</span>
          </summary>
          <pre className="overflow-x-auto">{JSON.stringify(e.input, null, 2)}</pre>
          {e.output && <pre className="overflow-x-auto">{e.output}</pre>}
        </details>
      );
    case "file_change":
      return (
        <details className={TOOL_CARD}>
          <summary className={TOOL_SUMMARY}>
            <FileDiff size={14} aria-hidden="true" className="text-muted" />
            <Link className="font-mono text-brand underline underline-offset-2" to={`${subpageHref(slug, "code")}?open=${encodeURIComponent(e.path)}`}>
              {e.path}
            </Link>{" "}
            <span className={`${statusChip(e.status)} ml-auto`}>({e.status})</span>
          </summary>
          <pre className="overflow-x-auto">{e.diff}</pre>
        </details>
      );
    case "approval_request": {
      const done = resolved[e.requestId];
      return (
        <div className="card space-y-2 border-warning bg-warning-soft p-3">
          <div className="flex items-center gap-2 font-semibold text-fg">
            <ShieldQuestion size={16} aria-hidden="true" className="text-warning" />
            {e.summary}
          </div>
          {e.detail && <pre className="overflow-x-auto rounded-lg bg-surface p-2 font-mono text-xs text-fg">{e.detail}</pre>}
          {done ? (
            <div className="flex items-center gap-1.5 text-sm text-muted">
              <Check size={14} aria-hidden="true" />
              {done === "decline" ? t("xrpcode.agent.declined", "Declined") : t("xrpcode.agent.allowed", "Allowed")}
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-primary btn-sm" onClick={() => onResolve(e.requestId, "accept")}>
                {t("xrpcode.agent.allow", "Allow")}
              </button>
              <button className="btn btn-secondary btn-sm" onClick={() => onResolve(e.requestId, "accept_for_chat")}>
                {t("xrpcode.agent.allowChat", "Allow for this chat")}
              </button>
              <button className="btn btn-ghost btn-sm" onClick={() => onResolve(e.requestId, "decline")}>
                {t("xrpcode.agent.decline", "Decline")}
              </button>
            </div>
          )}
        </div>
      );
    }
    case "turn_end":
      return e.reason === "error" ? <div role="alert" className="banner banner-danger">{e.error ?? t("xrpcode.agent.turnFailed", "The turn failed.")}</div> : e.reason === "interrupted" ? <div className="text-sm text-muted">{t("xrpcode.agent.stopped", "Stopped.")}</div> : null;
    case "status":
      return e.ready ? null : <div className="text-sm text-muted">{e.message ?? t("xrpcode.agent.notReady", "{{provider}} is not ready", { provider: e.provider })}</div>;
    default:
      return null;
  }
}
