/**
 * Typed access to the few host globals the shared package may use, plus
 * small byte helpers.
 *
 * `core/` compiles with the plain ES2023 library (no DOM, no Node types), so
 * `setTimeout`, `TextEncoder`, `fetch`, `WebSocket` and `AbortController` are
 * not declared there. Declaring them globally would clash with the DOM
 * library when the website type-checks these files, so they are reached
 * through `globalThis` with minimal local interfaces instead. Every accessor
 * looks the global up at call time, so test helpers that replace globals
 * (fake timers, mocked `fetch`, mock `WebSocket`) keep working.
 */

/** The subset of the host's timer API used here. */
interface TimerHost {
  setTimeout(cb: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** Opaque timer handle (a number in browsers, an object in Node). */
export type TimerHandle = unknown;

/** `setTimeout` of the host. */
export function setTimer(cb: () => void, ms: number): TimerHandle {
  return (globalThis as unknown as TimerHost).setTimeout(cb, ms);
}

/** `clearTimeout` of the host; ignores `undefined`/`null`. */
export function clearTimer(handle: TimerHandle): void {
  if (handle !== undefined && handle !== null) (globalThis as unknown as TimerHost).clearTimeout(handle);
}

/** Resolves after `ms` milliseconds. */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimer(resolve, ms));
}

// ---------------------------------------------------------------------------
// UTF-8
// ---------------------------------------------------------------------------

interface TextHost {
  TextEncoder: new () => { encode(s: string): Uint8Array };
  TextDecoder: new (label?: string) => { decode(b: Uint8Array): string };
}

/** UTF-8 bytes of `s`. */
export function utf8Encode(s: string): Uint8Array {
  return new (globalThis as unknown as TextHost).TextEncoder().encode(s);
}

/** Decodes UTF-8 (invalid sequences become U+FFFD). */
export function utf8Decode(b: Uint8Array): string {
  return new (globalThis as unknown as TextHost).TextDecoder("utf-8").decode(b);
}

// ---------------------------------------------------------------------------
// Bytes
// ---------------------------------------------------------------------------

/** Concatenates byte arrays into a new array. */
export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

/** Index of `needle` in `hay` at or after `from`, or -1. */
export function indexOfBytes(hay: Uint8Array, needle: Uint8Array, from = 0): number {
  if (needle.length === 0) return from <= hay.length ? from : -1;
  const last = hay.length - needle.length;
  outer: for (let i = from; i <= last; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (hay[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Standard base64 (with `=` padding) of `bytes`. */
export function base64Encode(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : "=";
    out += i + 2 < bytes.length ? B64[n & 63] : "=";
  }
  return out;
}

/** Decodes standard base64; whitespace is ignored. Throws on invalid characters. */
export function base64Decode(text: string): Uint8Array {
  const clean = text.replace(/[\s=]/g, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let value = 0;
  let o = 0;
  for (const ch of clean) {
    const v = B64.indexOf(ch);
    if (v < 0) throw new Error("Invalid base64 character: " + JSON.stringify(ch));
    value = (value << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (value >> bits) & 0xff;
    }
  }
  return out.subarray(0, o);
}

// ---------------------------------------------------------------------------
// fetch / AbortController
// ---------------------------------------------------------------------------

/** The subset of a `fetch` `Response` used here. */
export interface FetchResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

/** Signal of an `AbortController`. */
export interface AbortSignalLike {
  readonly aborted: boolean;
}

interface FetchHost {
  fetch(url: string, init?: { method?: string; signal?: AbortSignalLike }): Promise<FetchResponseLike>;
  AbortController: new () => { signal: AbortSignalLike; abort(): void };
}

/**
 * `fetch(url)` that is aborted after `timeoutMs`. Rejects on network errors,
 * on the timeout, or when `fetch` is missing.
 */
export async function fetchWithTimeout(
  url: string,
  init: { method?: string },
  timeoutMs: number,
): Promise<FetchResponseLike> {
  const host = globalThis as unknown as FetchHost;
  const controller = new host.AbortController();
  const timer = setTimer(() => controller.abort(), timeoutMs);
  try {
    return await host.fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimer(timer);
  }
}

// ---------------------------------------------------------------------------
// WebSocket
// ---------------------------------------------------------------------------

/** Close event of a WebSocket. */
export interface WebSocketCloseEventLike {
  code: number;
  reason: string;
}

/** The subset of the standard `WebSocket` used by `WebSocketTransport`. */
export interface WebSocketLike {
  binaryType: string;
  readonly readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onclose: ((ev: WebSocketCloseEventLike) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  send(data: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
}

export type WebSocketCtor = new (url: string) => WebSocketLike;

/** The host's `WebSocket` class (browsers, Node ≥ 22). Throws when missing. */
export function getWebSocketCtor(): WebSocketCtor {
  const ctor = (globalThis as unknown as { WebSocket?: WebSocketCtor }).WebSocket;
  if (!ctor) throw new Error("WebSocket is not available in this environment");
  return ctor;
}
