// One chat: its turns (message, work log, answer) plus the composer.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import type { AgentEvent, Chat, ChatImage, ImageUpload } from "@xrpcode/core";
import { useTranslation } from "@/site/i18n";
import { agentClient } from "./agent-client";
import { AgentMarkdown } from "./AgentMarkdown";
import { EMPTY, loadHistory, pendingApproval, reduce, turnsOf, type Turn, type ViewState } from "./chat-state";
import { Composer } from "./Composer";
import { WorkLog } from "./WorkLog";

const DEFAULT_TITLE = "New chat";

/** Renames a still-untitled chat from its first user message, matching ChatStore.append (#192). */
export function applyFirstMessageTitle(chat: Chat, text: string): Chat {
  if (chat.title && chat.title !== DEFAULT_TITLE) return chat;
  const next = text.replace(/\s+/g, " ").trim().slice(0, 60);
  return next ? { ...chat, title: next } : chat;
}

interface ChatViewProps {
  slug: string;
  chatId: string;
  /** `false`: the chat's agent cannot read images. */
  imagesSupported?: boolean;
  onUserMessage?: (text: string) => void;
}

export function ChatView({ slug, chatId, imagesSupported, onUserMessage }: ChatViewProps) {
  const { t } = useTranslation();
  const [chat, setChat] = useState<Chat | null>(null);
  const [state, setState] = useState<ViewState>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const onUserMessageRef = useRef(onUserMessage);
  onUserMessageRef.current = onUserMessage;

  // On every (re)open of the socket the app replays the running turn while the history is
  // still loading: those events wait in `buffer`, so the order of the two does not matter.
  useEffect(() => {
    let alive = true;
    let buffer: AgentEvent[] | null = null;
    let loads = 0;
    setState(EMPTY);
    setChat(null);
    setError(null);
    const reload = () => {
      const load = ++loads;
      buffer = [];
      const finish = (base: (s: ViewState) => ViewState) => {
        if (!alive || load !== loads) return; // a newer reload took over
        const waiting = buffer ?? [];
        buffer = null;
        setState((s) => waiting.reduce(reduce, base(s)));
      };
      agentClient.chat(chatId).then(
        (d) => {
          if (alive) setChat(d.chat);
          finish(() => loadHistory(d.events));
        },
        (e: Error) => {
          if (alive) setError(e.message);
          finish((s) => s);
        },
      );
    };
    const unsubscribe = agentClient.subscribe(
      chatId,
      (e) => {
        if (!alive) return;
        if (buffer) buffer.push(e);
        else setState((s) => reduce(s, e));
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
  }, [state.events.length, state.live, state.thinking]);

  const send = useCallback(
    async (text: string, images: ImageUpload[]) => {
      setError(null);
      try {
        await agentClient.send(chatId, text, images);
        onUserMessageRef.current?.(text);
      } catch (e) {
        setError((e as Error).message);
        throw e; // the composer restores the message
      }
    },
    [chatId],
  );
  const guard = (p: Promise<unknown>) => void p.catch((e: Error) => setError(e.message));

  const turns = useMemo(() => turnsOf(state), [state]);
  const notReady = state.events.filter((e) => e.type === "status").pop();
  const busy = turns[turns.length - 1]?.steps.some((e) => e.type === "tool" && e.status === "running");
  // Nothing on screen shows progress: say that the agent is thinking (#194).
  const showThinking = state.running && !state.live && !state.thinking && !busy && !pendingApproval(state);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Centered message column */}
      <div className="flex-1 overflow-y-auto px-4 py-6">
        <div className="mx-auto max-w-3xl space-y-4">
          {turns.map((turn, i) => (
            <div key={i} className="space-y-3">
              {turn.user && <UserMessage chatId={chatId} text={turn.user.text} images={turn.user.images ?? []} />}
              <WorkLog
                turn={turn}
                slug={slug}
                resolved={state.resolved}
                onResolve={(id, d) => guard(agentClient.resolve(id, d))}
                thinking={turn.running ? state.thinking : ""}
              />
              {turn.answer && <AgentMarkdown text={turn.answer} />}
              <TurnEnd turn={turn} />
            </div>
          ))}
          {state.live && (
            <div className="[&>div>*:last-child]:after:ml-0.5 [&>div>*:last-child]:after:animate-pulse [&>div>*:last-child]:after:content-['▍']">
              <AgentMarkdown text={state.live} />
            </div>
          )}
          {showThinking && (
            <div role="status" className="flex items-center gap-2 text-sm text-muted">
              <Loader2 size={14} aria-hidden="true" className="animate-spin text-brand" />
              {t("xrpcode.agent.thinking", "Thinking…")}
            </div>
          )}
          {notReady?.type === "status" && !notReady.ready && (
            <div className="text-sm text-muted">{notReady.message ?? t("xrpcode.agent.notReady", "{{provider}} is not ready", { provider: notReady.provider })}</div>
          )}
          <div ref={bottom} />
        </div>
      </div>
      {error && <p role="alert" className="banner banner-danger mx-auto mb-2 w-full max-w-3xl">{error}</p>}
      <Composer
        key={chatId}
        chatId={chatId}
        chat={chat}
        running={state.running}
        waiting={pendingApproval(state)}
        imagesSupported={imagesSupported}
        onSend={send}
        onStop={() => guard(agentClient.interrupt(chatId))}
        onChange={(patch) => guard(agentClient.updateChat(chatId, patch).then(setChat))}
      />
    </div>
  );
}

function UserMessage({ chatId, text, images }: { chatId: string; text: string; images: ChatImage[] }) {
  return (
    <div className="ml-auto w-fit max-w-[85%] space-y-2 rounded-2xl rounded-br-md bg-brand-soft px-4 py-2.5 text-fg">
      {images.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {images.map((i) => (
            <StoredImage key={i.name} chatId={chatId} image={i} />
          ))}
        </div>
      )}
      {text && <div className="whitespace-pre-wrap break-words">{text}</div>}
    </div>
  );
}

/** A thumbnail of an image stored by the app; a click opens it. */
function StoredImage({ chatId, image }: { chatId: string; image: ChatImage }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    let created: string | null = null;
    agentClient.image(chatId, image.name).then(
      (bytes) => {
        if (!alive) return;
        created = URL.createObjectURL(new Blob([bytes as BlobPart], { type: image.mime }));
        setUrl(created);
      },
      () => undefined, // the placeholder stays
    );
    return () => {
      alive = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [chatId, image.name, image.mime]);
  if (!url) return <div className="h-24 w-24 rounded-lg bg-surface-2" />;
  return (
    <a href={url} target="_blank" rel="noreferrer">
      <img src={url} alt={t("xrpcode.agent.attachedImage", "Attached image")} className="h-24 max-w-48 rounded-lg object-cover" />
    </a>
  );
}

function TurnEnd({ turn }: { turn: Turn }) {
  const { t } = useTranslation();
  if (turn.end?.reason === "error") return <div role="alert" className="banner banner-danger">{turn.end.error ?? t("xrpcode.agent.turnFailed", "The turn failed.")}</div>;
  if (turn.end?.reason === "interrupted") return <div className="text-sm text-muted">{t("xrpcode.agent.stopped", "Stopped.")}</div>;
  return null;
}
