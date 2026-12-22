// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dictationAvailable, startDictation } from "@/agent/dictation";

/** Scripted stand-in for the browser's SpeechRecognition. */
class FakeRecognition extends EventTarget {
  static last: FakeRecognition;
  lang = "";
  start = vi.fn();
  stop = vi.fn();
  abort = vi.fn();
  constructor() {
    super();
    FakeRecognition.last = this;
  }
  /** Results so far: [text, isFinal]. */
  words(...results: [string, boolean][]) {
    this.dispatchEvent(Object.assign(new Event("result"), { results: results.map(([transcript, isFinal]) => ({ isFinal, 0: { transcript } })) }));
  }
  fail(error: string) {
    this.dispatchEvent(Object.assign(new Event("error"), { error }));
  }
  end() {
    this.dispatchEvent(new Event("end"));
  }
}

const onText = vi.fn();
const onEnd = vi.fn();
const begin = () => ({ dictation: startDictation({ lang: "en", onText, onEnd }), rec: FakeRecognition.last });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("webkitSpeechRecognition", FakeRecognition);
  vi.stubGlobal("isSecureContext", true);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("dictation", () => {
  it("needs the browser API and a secure page", () => {
    expect(dictationAvailable()).toBe(true);
    vi.stubGlobal("isSecureContext", false);
    expect(dictationAvailable()).toBe(false);
  });

  it("reports every final word once, and the current guess", () => {
    const { rec } = begin();
    rec.words(["drive", false]);
    rec.words(["drive forward", true], [" ten", false]);
    rec.words(["drive forward", true], [" ten centimeters", true]);
    expect(onText.mock.calls).toEqual([["", "drive"], ["drive forward", " ten"], [" ten centimeters", ""]]);
  });

  it("restarts when the browser ends early, and gives up after 5 rounds without words", () => {
    const { rec } = begin();
    rec.fail("no-speech");
    for (let i = 0; i < 5; i++) rec.end();
    expect(rec.start).toHaveBeenCalledTimes(6);
    expect(onEnd).not.toHaveBeenCalled();
    rec.end();
    expect(onEnd).toHaveBeenCalledWith("Stopped listening: no speech heard");
  });

  it("explains a blocked microphone", () => {
    const { rec } = begin();
    rec.fail("not-allowed");
    rec.end();
    expect(onEnd).toHaveBeenCalledWith("Microphone blocked: allow it for this site");
  });

  it("stop waits for the last words, but not forever; cancel drops them", () => {
    vi.useFakeTimers();
    const a = begin();
    a.dictation.stop();
    a.rec.words(["bye", true]);
    a.rec.end();
    expect(onText).toHaveBeenCalledWith("bye", "");
    expect(onEnd).toHaveBeenCalledWith(null);
    const b = begin();
    b.dictation.stop();
    vi.advanceTimersByTime(2000);
    expect(onEnd).toHaveBeenCalledTimes(2);
    onText.mockClear();
    const c = begin();
    c.dictation.cancel();
    c.rec.words(["late", true]);
    expect(onText).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(3);
  });
});
