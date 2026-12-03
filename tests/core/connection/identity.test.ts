// Tests for core/src/connection/identity.ts (specs/connection.md → Tests → identity.test.ts).
import { describe, expect, it } from "vitest";
import {
  defaultName,
  formatSlug,
  isSystemPath,
  isValidName,
  normalizeName,
  parseSlug,
  resolveSlug,
  shortIdFromBleName,
  shortIdFromId,
  summaryKey,
  type RobotSummary,
} from "../../../core/src/index";

/** A summary with only the fields `resolveSlug` looks at. */
function robot(id: string, shortId: string, name: string, lastSeen: number | null): RobotSummary {
  return { id, shortId, name, model: null, transports: {}, best: null, connection: null, running: null, lastSeen };
}

describe("shortIdFromId", () => {
  it("takes the slice [11:16]", () => {
    expect(shortIdFromId("bd545c596a4d500a")).toBe("d500a");
    expect(shortIdFromId("BD545C596A4D500A")).toBe("d500a");
  });
  it("rejects non-hex and wrong lengths", () => {
    expect(() => shortIdFromId("bd545c596a4d500g")).toThrow();
    expect(() => shortIdFromId("bd545c596a4d500")).toThrow();
    expect(() => shortIdFromId("bd545c596a4d500aa")).toThrow();
  });
});

describe("names", () => {
  it("accepts valid names", () => {
    for (const n of ["a", "alice-bot", "a".repeat(24), "xrp-0c85e"]) expect(isValidName(n)).toBe(true);
  });
  it("rejects invalid names", () => {
    for (const n of ["", "-a", "a-", "Alice", "a".repeat(25), "a_b"]) expect(isValidName(n)).toBe(false);
  });
  it("normalizes free text", () => {
    expect(normalizeName("  Alice's Bot!! ")).toBe("alice-s-bot");
    expect(normalizeName("!!!")).toBe("");
    // Cut to 24 characters without a trailing "-".
    expect(normalizeName("abcdefghijklmnopqrstuvw xyz")).toBe("abcdefghijklmnopqrstuvw");
    expect(isValidName(normalizeName("x".repeat(40)))).toBe(true);
  });
  it("builds the default name", () => {
    expect(defaultName("0c85e")).toBe("xrp-0c85e");
  });
});

describe("slugs", () => {
  it("round-trips names containing '-'", () => {
    for (const [n, s] of [
      ["alice", "0c85e"],
      ["my-cool-bot", "d500a"],
      ["xrp-0c85e", "0c85e"],
    ]) {
      expect(parseSlug(formatSlug(n, s))).toEqual({ name: n, shortId: s });
    }
  });
  it("rejects slugs without a hex short id", () => {
    expect(parseSlug("alice")).toBeNull();
    expect(parseSlug("alice-zzzzz")).toBeNull();
    expect(parseSlug("-0c85e")).toBeNull();
  });
});

describe("resolveSlug", () => {
  const robots = [
    robot("1".repeat(11) + "abcde", "abcde", "bob", 300),
    robot("2".repeat(11) + "abcde", "abcde", "alice", 100),
    robot("3".repeat(11) + "abcde", "abcde", "carol", 200),
    robot("4".repeat(11) + "fffff", "fffff", "alice", 400),
    robot("5".repeat(11) + "00000", "00000", "my-bot-abcdf", 50),
  ];

  it("orders same short id: name match first, then newest", () => {
    const r = resolveSlug("alice-abcde", robots).map((x) => x.name);
    expect(r).toEqual(["alice", "bob", "carol"]);
  });
  it("name-only slug returns all robots with that name, newest first", () => {
    const r = resolveSlug("alice", robots);
    expect(r.map((x) => x.shortId)).toEqual(["fffff", "abcde"]);
  });
  it("falls back to the name when no robot has the short id", () => {
    const r = resolveSlug("my-bot-abcdf", robots);
    expect(r.map((x) => x.name)).toEqual(["my-bot-abcdf"]);
  });
  it("returns [] for invalid input", () => {
    expect(resolveSlug("Not A Name", robots)).toEqual([]);
    expect(resolveSlug("nobody", robots)).toEqual([]);
  });
});

describe("shortIdFromBleName", () => {
  it("parses XRP-<5 hex>", () => {
    expect(shortIdFromBleName("XRP-0c85e")).toBe("0c85e");
    expect(shortIdFromBleName("XRP-0c85")).toBeNull();
    expect(shortIdFromBleName("Foo-0c85e")).toBeNull();
  });
});

describe("types helpers", () => {
  it("isSystemPath matches entries and their children only", () => {
    expect(isSystemPath("/lib/XRPLib")).toBe(true);
    expect(isSystemPath("/lib/XRPLib/motor.py")).toBe(true);
    expect(isSystemPath("/boot.py")).toBe(true);
    expect(isSystemPath("/lib/XRPLibrary/x.py")).toBe(false);
    expect(isSystemPath("/main.py")).toBe(false);
  });
  it("summaryKey uses the id, else the port or device", () => {
    const s = robot("bd545c596a4d500a", "d500a", "x", null);
    expect(summaryKey(s)).toBe("bd545c596a4d500a");
    expect(summaryKey({ ...s, id: null, transports: { usb: { available: true, detail: "COM5" } } })).toBe("usb:COM5");
    expect(summaryKey({ ...s, id: null, transports: { bluetooth: { available: true, detail: "XRP-0c85e" } } })).toBe(
      "ble:XRP-0c85e",
    );
  });
});
