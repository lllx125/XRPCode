// Tests for core/src/connection/xpp.ts (specs/connection.md → Tests → xpp.test.ts).
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  XPP_STANDARD_IDS,
  XPP_TYPE,
  decodeXppPayload,
  encodeXpp,
  type XppMessage,
} from "../../../core/src/index";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

/** Splits concatenated frames and decodes each payload. */
function decodeFrames(bytes: Uint8Array): XppMessage[] {
  const out: XppMessage[] = [];
  let i = 0;
  while (i < bytes.length) {
    expect([bytes[i], bytes[i + 1]]).toEqual([0xaa, 0x55]);
    const len = bytes[i + 3];
    expect([bytes[i + 4 + len], bytes[i + 5 + len]]).toEqual([0x55, 0xaa]);
    const msg = decodeXppPayload(bytes[i + 2], bytes.subarray(i + 4, i + 4 + len));
    expect(msg).not.toBeNull();
    out.push(msg as XppMessage);
    i += len + 6;
  }
  return out;
}

describe("encodeXpp / decodeXppPayload", () => {
  const messages: XppMessage[] = [
    { type: "var_def", name: "speed", varType: 2, permissions: 3, id: 38 },
    { type: "var_def", name: "größe", varType: 1, permissions: 1, id: 200 },
    {
      type: "var_update",
      values: [
        { id: 1, type: 2, value: -0.5 },
        { id: 5, type: 1, value: 1 },
        { id: 39, type: 1, value: -123456 },
        { id: 19, type: 3, value: true },
        { id: 20, type: 3, value: false },
      ],
    },
    { type: "subscribe", id: 1, rateHz: 50 },
    { type: "unsubscribe", id: 1 },
    { type: "program_start" },
    { type: "program_end" },
    { type: "heartbeat", payload: Uint8Array.of(1, 0, 0, 0, 2, 0, 0, 0) },
  ];

  it("round-trips every message type", () => {
    for (const msg of messages) expect(decodeFrames(encodeXpp(msg))).toEqual([msg]);
  });

  it("uses little-endian layouts", () => {
    const frame = encodeXpp({
      type: "var_update",
      values: [
        { id: 2, type: 1, value: 0x01020304 },
        { id: 3, type: 2, value: 1.5 },
        { id: 4, type: 3, value: true },
      ],
    });
    // count, (id, type, int32 LE), (id, type, float32 LE), (id, type, bool)
    expect(hex(frame)).toBe("aa55" + "02" + "10" + "03" + "020104030201" + "03020000c03f" + "040301" + "55aa");
  });

  it("splits a var_update with 60 values into two frames", () => {
    const values = Array.from({ length: 60 }, (_, i) => ({ id: i + 1, type: 3 as const, value: i % 2 === 0 }));
    const decoded = decodeFrames(encodeXpp({ type: "var_update", values }));
    expect(decoded).toHaveLength(2);
    expect(decoded.flatMap((m) => (m.type === "var_update" ? m.values : []))).toEqual(values);
  });

  it("keeps each payload within 251 bytes", () => {
    const values = Array.from({ length: 50 }, (_, i) => ({ id: i, type: 1 as const, value: i }));
    const bytes = encodeXpp({ type: "var_update", values });
    const decoded = decodeFrames(bytes);
    expect(decoded.length).toBe(2); // 50 × 6 + 1 bytes > 251
  });

  it("rejects malformed payloads", () => {
    expect(decodeXppPayload(XPP_TYPE.VAR_UPDATE, Uint8Array.of(0))).toBeNull();
    expect(decodeXppPayload(XPP_TYPE.VAR_UPDATE, Uint8Array.of(1, 5, 1, 0))).toBeNull();
    expect(decodeXppPayload(XPP_TYPE.VAR_DEF, Uint8Array.of(9, 0x61))).toBeNull();
    expect(decodeXppPayload(XPP_TYPE.SUBSCRIBE, Uint8Array.of(1))).toBeNull();
    expect(decodeXppPayload(99, new Uint8Array(0))).toBeNull();
  });
});

describe("official puppet.py compatibility", () => {
  const fixtures = JSON.parse(readFileSync(path.join(here, "fixtures/xpp-official.json"), "utf8")) as Record<
    string,
    string
  >;
  const cases: [string, XppMessage][] = [
    ["var_def_speed_float_rw_38", { type: "var_def", name: "speed", varType: 2, permissions: 3, id: 38 }],
    ["var_update_float_38_1.5", { type: "var_update", values: [{ id: 38, type: 2, value: 1.5 }] }],
    ["var_update_int_39_-123456", { type: "var_update", values: [{ id: 39, type: 1, value: -123456 }] }],
    ["var_update_bool_19_true", { type: "var_update", values: [{ id: 19, type: 3, value: true }] }],
    ["subscribe_39_50hz", { type: "subscribe", id: 39, rateHz: 50 }],
    ["unsubscribe_39", { type: "unsubscribe", id: 39 }],
    ["program_start", { type: "program_start" }],
    ["program_end", { type: "program_end" }],
    ["heartbeat_1_2_3", { type: "heartbeat", payload: Uint8Array.of(1, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0) }],
  ];

  it.each(cases)("%s matches the official bytes", (key, msg) => {
    expect(hex(encodeXpp(msg))).toBe(fixtures[key]);
  });

  it("has the 37 standard ids", () => {
    expect(Object.keys(XPP_STANDARD_IDS)).toHaveLength(37);
    expect(new Set(Object.values(XPP_STANDARD_IDS)).size).toBe(37);
    expect(XPP_STANDARD_IDS["$gamepad.enabled"]).toBe(19);
    expect(XPP_STANDARD_IDS["$voltage"]).toBe(37);
  });

  // The official source is looked up in $XRP_MICROPYTHON_DIR, or a checkout next to the repo.
  const candidates = [
    process.env.XRP_MICROPYTHON_DIR,
    path.join(repoRoot, "../XRP_MicroPython"),
    path.join(repoRoot, "tmp/XRP_MicroPython"),
  ]
    .filter((d): d is string => Boolean(d))
    .map((d) => path.join(d, "XRPLib/puppet.py"));
  const puppetPy = candidates.find((p) => existsSync(p));

  it.skipIf(!puppetPy)("XPP_STANDARD_IDS equals _STANDARD_VAR_IDS of puppet.py", () => {
    const source = readFileSync(puppetPy as string, "utf8");
    const block = /_STANDARD_VAR_IDS\s*=\s*\{([\s\S]*?)\}/.exec(source);
    expect(block).not.toBeNull();
    const official: Record<string, number> = {};
    for (const m of (block as RegExpExecArray)[1].matchAll(/['"]([^'"]+)['"]\s*:\s*(\d+)/g)) {
      official[m[1]] = Number(m[2]);
    }
    expect(XPP_STANDARD_IDS).toEqual(official);
  });
});
