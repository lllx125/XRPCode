// The input box of a chat: text with a saved draft, images, dictation, model and policy.
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUp, ImagePlus, Mic, Square, X } from "lucide-react";
import { IMAGE_TYPES, MAX_IMAGE_BYTES, MAX_IMAGES, type AgentModel, type Chat, type ImageUpload } from "@xrpcode/core";
import { useTranslation } from "@/site/i18n";
import { agentClient } from "./agent-client";
import { dictationAvailable, startDictation, type Dictation } from "./dictation";
import { readDraft, writeDraft, writeLastModel } from "./last-chat";

interface ComposerProps {
  chatId: string;
  /** `null` until loaded. */
  chat: Chat | null;
  running: boolean;
  /** An approval card waits for an answer. */
  waiting: boolean;
  /** `false`: the agent cannot read images. */
  imagesSupported?: boolean;
  /** Rejects when the message was not accepted; it is put back then. */
  onSend(text: string, images: ImageUpload[]): Promise<void>;
  onStop(): void;
  onChange(patch: { policy?: Chat["policy"]; model?: string | null }): void;
}

/** Joins dictated words to the text before them. */
const join = (a: string, b: string) => (a && b && !/\s$/.test(a) && !/^\s/.test(b) ? `${a} ${b}` : a + b);

const SELECT = "max-w-48 truncate rounded-md bg-transparent px-1 py-1 text-xs text-muted hover:text-fg";

/** Mount it with `key={chatId}`: every chat has its own draft. */
export function Composer({ chatId, chat, running, waiting, imagesSupported, onSend, onStop, onChange }: ComposerProps) {
  const { t, i18n } = useTranslation();
  const [text, setTextState] = useState(() => readDraft(chatId));
  const [images, setImages] = useState<ImageUpload[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const textRef = useRef(text);
  const dictation = useRef<Dictation | null>(null);
  /** Dictation: the settled text, and the current guess shown after it. */
  const settled = useRef("");
  const guess = useRef("");
  const fileInput = useRef<HTMLInputElement>(null);

  const setText = useCallback(
    (value: string) => {
      textRef.current = value;
      setTextState(value);
      writeDraft(chatId, value);
    },
    [chatId],
  );
  useEffect(() => () => dictation.current?.cancel(), []);

  // -- images ----------------------------------------------------------------

  const addFiles = async (files: File[]) => {
    if (files.length === 0) return;
    if (imagesSupported === false) return setNote(t("xrpcode.agent.noImages", "This agent can't read images"));
    const good = files.filter((f) => IMAGE_TYPES.includes(f.type) && f.size <= MAX_IMAGE_BYTES);
    const room = MAX_IMAGES - images.length;
    setNote(good.length < files.length || good.length > room ? t("xrpcode.agent.imageLimits", "Up to 4 PNG, JPEG or WebP images of at most 5 MB each") : null);
    const added = await Promise.all(good.slice(0, Math.max(0, room)).map(readImage));
    setImages((list) => [...list, ...added].slice(0, MAX_IMAGES));
  };

  // -- dictation -------------------------------------------------------------

  const toggleDictation = () => {
    if (dictation.current) return dictation.current.stop();
    settled.current = textRef.current;
    guess.current = "";
    setNote(null);
    try {
      dictation.current = startDictation({
        lang: i18n.language || navigator.language,
        onText: (final, interim) => {
          settled.current = join(settled.current, final);
          guess.current = interim;
          setText(join(settled.current, interim));
        },
        onEnd: (error) => {
          dictation.current = null;
          setListening(false);
          setNote(error);
        },
      });
      setListening(true);
    } catch (e) {
      setNote((e as Error).message);
    }
  };
  const onType = (value: string) => {
    setText(value);
    // Typing while listening: keep the edit, but not the guess that will arrive again as final words.
    settled.current = guess.current && value.endsWith(guess.current) ? value.slice(0, -guess.current.length) : value;
  };

  // -- send ------------------------------------------------------------------

  const canSend = text.trim() !== "" || images.length > 0;
  const send = async () => {
    if (!canSend) return;
    dictation.current?.cancel();
    const message = text.trim();
    const sent = images;
    setText("");
    setImages([]);
    setNote(null);
    try {
      await onSend(message, sent);
    } catch {
      // Put the message back, unless a new one was started meanwhile.
      if (!textRef.current) setText(message);
      setImages((list) => (list.length > 0 ? list : sent));
    }
  };

  return (
    <form
      className="mx-auto mb-4 w-full max-w-3xl rounded-2xl border border-line bg-surface p-2 shadow-soft focus-within:border-brand"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        void addFiles([...e.dataTransfer.files]);
      }}
    >
      {images.length > 0 && (
        <div className="flex flex-wrap gap-2 p-1">
          {images.map((image, i) => (
            <div key={i} className="relative">
              <img src={`data:${image.mime};base64,${image.data}`} alt={t("xrpcode.agent.attachedImage", "Attached image")} className="h-16 w-16 rounded-lg object-cover" />
              <button
                type="button"
                className="absolute -right-1.5 -top-1.5 rounded-full border border-line bg-surface p-0.5"
                aria-label={t("xrpcode.agent.removeImage", "Remove image")}
                onClick={() => setImages((list) => list.filter((_, j) => j !== i))}
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
      <textarea
        aria-label={t("xrpcode.agent.message", "Message")}
        placeholder={waiting ? t("xrpcode.agent.waitingApproval", "Waiting for your approval") : undefined}
        className="max-h-40 w-full resize-none bg-transparent px-2 py-1.5 text-fg outline-none placeholder:text-muted"
        rows={2}
        value={text}
        onChange={(e) => onType(e.target.value)}
        onPaste={(e) => {
          const files = [...e.clipboardData.files];
          if (files.length === 0) return; // plain text: the browser inserts it
          e.preventDefault();
          void addFiles(files);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") dictation.current?.stop();
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void send();
          }
        }}
      />
      {note && <p role="status" className="px-2 pb-1 text-xs text-muted">{note}</p>}
      <div className="flex flex-wrap items-center gap-1">
        <input
          ref={fileInput}
          type="file"
          accept={IMAGE_TYPES.join(",")}
          multiple
          hidden
          onChange={(e) => {
            void addFiles([...(e.target.files ?? [])]);
            e.target.value = ""; // the same file can be picked again
          }}
        />
        <button
          type="button"
          className="icon-btn"
          disabled={imagesSupported === false}
          title={imagesSupported === false ? t("xrpcode.agent.noImages", "This agent can't read images") : t("xrpcode.agent.attachImage", "Attach images")}
          aria-label={t("xrpcode.agent.attachImage", "Attach images")}
          onClick={() => fileInput.current?.click()}
        >
          <ImagePlus size={16} />
        </button>
        {dictationAvailable() && (
          <button
            type="button"
            className={`icon-btn ${listening ? "text-danger" : ""}`}
            aria-pressed={listening}
            title={listening ? t("xrpcode.agent.stopDictation", "Stop dictation") : t("xrpcode.agent.dictate", "Dictate")}
            aria-label={t("xrpcode.agent.dictate", "Dictate")}
            onClick={toggleDictation}
          >
            <Mic size={16} className={listening ? "animate-pulse" : ""} />
          </button>
        )}
        {chat && <ModelMenu chat={chat} running={running} onChange={(model) => onChange({ model })} />}
        {chat && (
          <select
            className={SELECT}
            aria-label={t("xrpcode.agent.policy", "Robot actions")}
            value={chat.policy}
            onChange={(e) => onChange({ policy: e.target.value as Chat["policy"] })}
          >
            <option value="ask">{t("xrpcode.agent.policyAsk", "Ask before robot actions")}</option>
            <option value="allow_robot_actions">{t("xrpcode.agent.policyAllow", "Allow robot actions for this chat")}</option>
          </select>
        )}
        <span className="flex-1" />
        {running && (
          <button type="button" className="btn btn-secondary h-9 shrink-0 rounded-full" onClick={onStop}>
            <Square size={14} aria-hidden="true" />
            {t("xrpcode.agent.stop", "Stop")}
          </button>
        )}
        {(!running || canSend) && (
          <button className="btn btn-primary h-9 shrink-0 rounded-full" disabled={!canSend}>
            <ArrowUp size={16} aria-hidden="true" />
            {t("xrpcode.agent.send", "Send")}
          </button>
        )}
      </div>
    </form>
  );
}

/** Picks the chat's model (#181); hidden while the agent offers no list. */
function ModelMenu({ chat, running, onChange }: { chat: Chat; running: boolean; onChange(model: string | null): void }) {
  const { t } = useTranslation();
  const [models, setModels] = useState<AgentModel[]>([]);
  // Asked again after each turn: Antigravity lists its models only once a session was opened.
  useEffect(() => {
    if (running) return;
    let alive = true;
    agentClient.models(chat.provider).then(
      (list) => alive && setModels(list),
      () => undefined, // no menu
    );
    return () => {
      alive = false;
    };
  }, [chat.provider, running]);

  if (models.length === 0) return null;
  const defaultId = models.find((m) => m.isDefault)?.id ?? "";
  const value = chat.model ?? defaultId;
  const known = models.some((m) => m.id === value);
  return (
    <select
      className={SELECT}
      aria-label={t("xrpcode.agent.model", "Model")}
      title={models.find((m) => m.id === value)?.description}
      value={value}
      onChange={(e) => {
        const model = e.target.value === defaultId ? null : e.target.value;
        writeLastModel(chat.provider, model);
        onChange(model);
      }}
    >
      {!known && <option value={value}>{value || t("xrpcode.agent.defaultModel", "Default model")}</option>}
      {models.map((m) => (
        <option key={m.id} value={m.id}>
          {m.label}
        </option>
      ))}
    </select>
  );
}

function readImage(file: File): Promise<ImageUpload> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ mime: file.type, data: String(reader.result).replace(/^data:[^,]*,/, "") });
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
