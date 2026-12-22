// Speech input for the composer (specs/agent.md -> "dictation.ts", #182), ported from WALI.
//
// Browsers end a recognition session by themselves (Chrome after a pause, Safari after each
// phrase), so it is restarted until the user stops it, and the reason is reported when it cannot go on.

/** The parts of the Web Speech API object used here. */
interface Recognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
}
interface ResultEvent extends Event {
  results: ArrayLike<{ isFinal: boolean; 0?: { transcript: string } }>;
}

/** Early ends in a row without any words before giving up. */
const MAX_RESTARTS = 5;
/** How long `stop()` waits for the last words. */
const STOP_TIMEOUT_MS = 2000;

function recognitionApi(): (new () => Recognition) | undefined {
  if (typeof window === "undefined") return undefined;
  const w = window as unknown as Record<string, (new () => Recognition) | undefined>;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

/** The browser has speech recognition and allows the microphone here (secure page). */
export function dictationAvailable(): boolean {
  return recognitionApi() !== undefined && window.isSecureContext;
}

function errorText(code: string): string {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone blocked: allow it for this site";
    case "audio-capture":
      return "No microphone found";
    case "network":
      return "Speech recognition needs internet";
    case "language-not-supported":
      return "Speech recognition doesn't support this language";
    default:
      return `Dictation error: ${code}`;
  }
}

export interface DictationOptions {
  lang: string;
  /** `final`: words that are settled now (append them); `interim`: the current guess for what follows. */
  onText(final: string, interim: string): void;
  /** Called once when listening ended; `error` says why when the user did not stop it. */
  onEnd(error: string | null): void;
}

export interface Dictation {
  /** Stops listening; words still being recognized arrive first. */
  stop(): void;
  /** Stops at once and drops them. */
  cancel(): void;
}

export function startDictation({ lang, onText, onEnd }: DictationOptions): Dictation {
  const Api = recognitionApi();
  if (!Api) throw new Error("Speech recognition is not supported in this browser");
  const recognition = new Api();
  recognition.lang = lang;
  recognition.continuous = true;
  recognition.interimResults = true;

  let stopping = false;
  let ended = false;
  let fatal: string | null = null;
  let restarts = 0;
  /** Index of the first result that is not final yet; starts over with each restart. */
  let firstInterim = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const finish = (error: string | null) => {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    onEnd(error);
  };

  recognition.addEventListener("result", (event) => {
    if (ended) return;
    restarts = 0;
    const { results } = event as ResultEvent;
    let final = "";
    let interim = "";
    for (let i = firstInterim; i < results.length; i++) {
      const words = results[i]?.[0]?.transcript ?? "";
      if (results[i]?.isFinal) {
        firstInterim = i + 1;
        final += words;
      } else interim += words;
    }
    onText(final, interim);
  });

  recognition.addEventListener("error", (event) => {
    const code = (event as Event & { error?: string }).error ?? "unknown";
    // These only end the current round; the `end` event that follows restarts it.
    if (code !== "no-speech" && code !== "aborted") fatal ??= errorText(code);
  });

  recognition.addEventListener("end", () => {
    if (ended) return;
    if (fatal || stopping) return finish(fatal);
    if (restarts >= MAX_RESTARTS) return finish("Stopped listening: no speech heard");
    restarts++;
    firstInterim = 0;
    onText("", ""); // a guess the browser dropped with this round
    try {
      recognition.start();
    } catch {
      finish("Dictation error: restart failed");
    }
  });

  recognition.start();
  return {
    stop() {
      if (ended || stopping) return;
      stopping = true;
      recognition.stop();
      timer = setTimeout(() => {
        finish(null); // the browser never sent `end`
        recognition.abort();
      }, STOP_TIMEOUT_MS);
    },
    cancel() {
      finish(null);
      recognition.abort();
    },
  };
}
