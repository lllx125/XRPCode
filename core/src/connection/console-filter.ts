/**
 * Separates XPP frames from console bytes (see `specs/connection.md` →
 * "console-filter.ts"; logic follows XRPWeb's `extractCompleteXPPPackets`).
 *
 * On USB and Wi-Fi the robot writes XPP frames into the same byte stream as
 * program output. Console text may itself contain `0xAA` or even `AA 55`, so
 * a candidate is only removed when it is a complete, well-formed frame;
 * anything else is passed through unchanged and in order.
 */

import { concatBytes } from "./platform";
import type { TransportKind } from "./types";
import { XPP_MAX_PAYLOAD, decodeXppPayload, type XppMessage } from "./xpp";

/** A candidate held longer than this (ms) is released as console bytes. */
export const XPP_HOLD_MAX_MS = 200;
/** A candidate longer than this (bytes) is released as console bytes. */
export const XPP_HOLD_MAX_BYTES = 300;

const EMPTY = new Uint8Array(0);

/** Result of scanning a buffer. */
interface ScanResult {
  console: number[];
  frames: XppMessage[];
  /** Index where an incomplete candidate starts (bytes from here are held), or -1. */
  holdFrom: number;
}

/**
 * Scans `bytes` for frames. Complete valid frames are decoded (a frame whose
 * payload does not decode is dropped); invalid candidates release their first
 * byte as console data and scanning continues after it.
 */
function scan(bytes: Uint8Array, start: number): ScanResult {
  const out: number[] = [];
  const frames: XppMessage[] = [];
  let i = start;
  while (i < bytes.length) {
    if (bytes[i] !== 0xaa) {
      out.push(bytes[i++]);
      continue;
    }
    // 0xAA: a possible frame start.
    if (i + 1 >= bytes.length) return { console: out, frames, holdFrom: i };
    if (bytes[i + 1] !== 0x55) {
      out.push(bytes[i++]);
      continue;
    }
    if (i + 4 > bytes.length) return { console: out, frames, holdFrom: i };
    const len = bytes[i + 3];
    if (len > XPP_MAX_PAYLOAD) {
      out.push(bytes[i++]);
      continue;
    }
    const total = 4 + len + 2;
    if (i + total > bytes.length) return { console: out, frames, holdFrom: i };
    if (bytes[i + 4 + len] !== 0x55 || bytes[i + 5 + len] !== 0xaa) {
      out.push(bytes[i++]);
      continue;
    }
    const msg = decodeXppPayload(bytes[i + 2], bytes.subarray(i + 4, i + 4 + len));
    if (msg) frames.push(msg);
    i += total;
  }
  return { console: out, frames, holdFrom: -1 };
}

export class XppFilter {
  /** Bytes of an incomplete candidate, starting with `0xAA`. */
  private held: Uint8Array = EMPTY;
  /** When the current candidate started being held (ms). */
  private heldSince = 0;
  /** Buffer of `pushXppOnly` (Bluetooth `XPP.tx`). */
  private xppOnly: Uint8Array = EMPTY;

  /** True while bytes of an incomplete candidate are held back. */
  get holding(): boolean {
    return this.held.length > 0;
  }

  /**
   * Splits a console chunk into plain console bytes and complete XPP frames,
   * keeping state across chunks. Calling it with an empty chunk releases a
   * candidate that has been held for more than 200 ms.
   */
  push(data: Uint8Array, now: number = Date.now()): { console: Uint8Array; frames: XppMessage[] } {
    const hadHeld = this.held.length > 0;
    const bytes = hadHeld ? concatBytes(this.held, data) : data;
    const consoleOut: number[] = [];
    const frames: XppMessage[] = [];
    let start = 0;
    for (;;) {
      const r = scan(bytes, start);
      consoleOut.push(...r.console);
      frames.push(...r.frames);
      if (r.holdFrom < 0) {
        this.held = EMPTY;
        break;
      }
      // Still the candidate that was held before (it starts at index 0)?
      const sameCandidate = hadHeld && r.holdFrom === 0;
      const since = sameCandidate ? this.heldSince : now;
      const length = bytes.length - r.holdFrom;
      if (now - since > XPP_HOLD_MAX_MS || length > XPP_HOLD_MAX_BYTES) {
        // Give up on this candidate: release its first byte, rescan the rest.
        consoleOut.push(bytes[r.holdFrom]);
        start = r.holdFrom + 1;
        continue;
      }
      this.held = bytes.slice(r.holdFrom);
      this.heldSince = since;
      break;
    }
    return { console: Uint8Array.from(consoleOut), frames };
  }

  /** Releases held bytes as console bytes (called when `run()` ends). */
  flush(): Uint8Array {
    const out = this.held;
    this.held = EMPTY;
    return out;
  }

  /**
   * Decodes frames from a stream that contains only frames (Bluetooth
   * `XPP.tx`). Bytes outside frames are dropped; partial frames are kept
   * for the next call.
   */
  pushXppOnly(data: Uint8Array): XppMessage[] {
    const bytes = concatBytes(this.xppOnly, data);
    const r = scan(bytes, 0);
    this.xppOnly = r.holdFrom >= 0 ? bytes.slice(r.holdFrom) : EMPTY;
    return r.frames;
  }
}

// ---------------------------------------------------------------------------
// Lease notices (#131)
// ---------------------------------------------------------------------------

/** `ESC ] xrp;lease;<transport>;<client id> BEL` is written by the robot on every takeover. */
const NOTICE_PREFIX = Uint8Array.from([0x1b, ...Array.from("]xrp;lease;").map((c) => c.charCodeAt(0))]);
const BEL = 0x07;
/** Held bytes reaching this length without a `BEL` are released unchanged. */
export const LEASE_HOLD_MAX_BYTES = 96;
/** Held bytes older than this (ms) are released when the filter is next pushed. */
export const LEASE_HOLD_MAX_MS = 200;
const NOTICE_TRANSPORTS = ["usb", "wifi", "bluetooth"];

export interface LeaseNotice {
  transport: TransportKind;
  clientId: string;
}

/** Parses the body between the prefix and `BEL`; `null` when it is not `<transport>;<id>`. */
function parseNoticeBody(body: Uint8Array): LeaseNotice | null {
  let text = "";
  for (const b of body) text += String.fromCharCode(b);
  const semi = text.indexOf(";");
  if (semi < 0) return null;
  const transport = text.slice(0, semi);
  const clientId = text.slice(semi + 1);
  if (!NOTICE_TRANSPORTS.includes(transport) || clientId.length === 0) return null;
  return { transport: transport as TransportKind, clientId };
}

/**
 * Removes lease notices from the console byte stream. A trailing partial
 * notice is held back for the next chunk (released unchanged once it reaches
 * 96 bytes without `BEL`, stops matching the pattern, or is stale).
 */
export class LeaseNoticeFilter {
  private held: Uint8Array = EMPTY;
  private heldSince = 0;

  /** True while bytes of a possible notice are held back. */
  get holding(): boolean {
    return this.held.length > 0;
  }

  push(data: Uint8Array, now: number = Date.now()): { bytes: Uint8Array; notices: LeaseNotice[] } {
    const stale = this.held.length > 0 && now - this.heldSince > LEASE_HOLD_MAX_MS;
    const bytes = this.held.length ? concatBytes(this.held, data) : data;
    const wasHeld = this.held.length > 0;
    this.held = EMPTY;
    const out: number[] = [];
    const notices: LeaseNotice[] = [];
    let i = 0;
    while (i < bytes.length) {
      if (bytes[i] !== 0x1b) {
        out.push(bytes[i++]);
        continue;
      }
      const rest = bytes.length - i;
      // How much of the fixed prefix is present (compare up to its length).
      const n = Math.min(rest, NOTICE_PREFIX.length);
      let matches = true;
      for (let k = 0; k < n; k++) if (bytes[i + k] !== NOTICE_PREFIX[k]) matches = false;
      if (!matches) {
        out.push(bytes[i++]);
        continue;
      }
      // Every path below either sets hold = true or continues the loop.
      let hold: boolean;
      if (rest < NOTICE_PREFIX.length) {
        hold = true; // prefix not complete yet
      } else {
        let end = -1;
        for (let k = i + NOTICE_PREFIX.length; k < bytes.length; k++) {
          if (bytes[k] === BEL) {
            end = k;
            break;
          }
        }
        if (end < 0) {
          if (rest >= LEASE_HOLD_MAX_BYTES) {
            out.push(bytes[i++]);
            continue;
          }
          hold = true;
        } else {
          const notice = parseNoticeBody(bytes.subarray(i + NOTICE_PREFIX.length, end));
          if (notice && end - i + 1 <= LEASE_HOLD_MAX_BYTES) {
            notices.push(notice);
            i = end + 1;
          } else {
            out.push(bytes[i++]);
          }
          continue;
        }
      }
      if (hold) {
        const sameCandidate = wasHeld && i === 0;
        if (sameCandidate && stale) {
          out.push(bytes[i++]);
          continue;
        }
        this.held = bytes.slice(i);
        this.heldSince = sameCandidate ? this.heldSince : now;
        break;
      }
    }
    return { bytes: Uint8Array.from(out), notices };
  }

  /** Releases held bytes unchanged. */
  flush(): Uint8Array {
    const out = this.held;
    this.held = EMPTY;
    return out;
  }
}
