import { describe, expect, it } from "vitest";
import { emptyTwin, parseTwin, serializeTwin, TwinTooLargeError, type TwinFile } from "@/twin/twin-file";

const example: TwinFile = {
  version: 1,
  notes: { servo_1: { text: "Claw servo", link: "/docs/hardware/servos" } },
  motors: [{ id: "m1", type: "n20", port: "motor_3", label: "Lift", position: [0.05, 0.08, 0.02], rotation: [0, 1.57, 0] }],
  model: {
    sha256: "ab".repeat(32),
    name: "my-xrp.glb",
    bytes: 734000,
    transform: { scale: 0.001, rotation: [0, 0, 0], position: [0, 0, 0] },
    board: { position: [0, 0.06, 0], rotation: [0, 0, 0] },
  },
  updated: 1763680000,
};

const motor = (id: string, port: string | null) => ({ ...example.motors[0], id, port });

describe("twin-file", () => {
  it("round-trips the example file", () => {
    expect(parseTwin(serializeTwin(example))).toEqual(example);
  });

  it("returns an empty twin for invalid JSON, missing text or a wrong version", () => {
    expect(parseTwin("{nope")).toEqual(emptyTwin());
    expect(parseTwin(null)).toEqual(emptyTwin());
    expect(parseTwin('{"version":2}')).toEqual(emptyTwin());
  });

  it("drops unknown fields", () => {
    const t = parseTwin(JSON.stringify({ ...example, extra: 1, notes: { a: { text: "x", junk: true } } }));
    expect(t).not.toHaveProperty("extra");
    expect(t.notes.a).toEqual({ text: "x" });
  });

  it.each([
    ["a note over 500 characters", { ...example, notes: { a: { text: "x".repeat(501) } } }],
    ["a javascript: link", { ...example, notes: { a: { text: "x", link: "javascript:alert(1)" } } }],
    ["a plain http link", { ...example, notes: { a: { text: "x", link: "http://example.com" } } }],
    ["five motors", { ...example, motors: ["motor_l", "motor_r", "motor_3", "motor_4", null].map((p, i) => motor("m" + i, p)) }],
    ["two motors on one port", { ...example, motors: [motor("a", "motor_3"), motor("b", "motor_3")] }],
    ["a non-motor port", { ...example, motors: [motor("a", "servo_1")] }],
  ])("rejects %s", (_name, bad) => {
    expect(parseTwin(JSON.stringify(bad))).toEqual(emptyTwin());
  });

  it("accepts https links and /docs/ paths", () => {
    const t = { ...example, notes: { a: { text: "x", link: "https://example.com/p" } } };
    expect(parseTwin(JSON.stringify(t)).notes.a.link).toBe("https://example.com/p");
  });

  it("throws TwinTooLargeError above 8 KB", () => {
    const notes: TwinFile["notes"] = {};
    for (let i = 0; i < 20; i++) notes["n" + i] = { text: "y".repeat(500) };
    expect(() => serializeTwin({ ...example, notes })).toThrow(TwinTooLargeError);
  });
});
