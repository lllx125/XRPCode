import { describe, expect, it } from "vitest";
import { DEFAULT_LAYOUT } from "../../../web/src/control/default-layout";
import { INPUTS } from "../../../web/src/control/inputs";
import { layoutInputs, parseLayout } from "../../../web/src/control/layout";

const example = {
  version: 1,
  title: "Line follower",
  grid: [12, 6],
  widgets: [
    { type: "joystick", x: 0, y: 1, w: 4, h: 4, axes: ["X1", "Y1"], label: "Drive" },
    { type: "button", x: 9, y: 2, w: 2, h: 2, input: "BUTTON_A", label: "Go", mode: "hold" },
    { type: "slider", x: 5, y: 0, w: 2, h: 6, input: "Y2", orientation: "vertical", spring: false },
    { type: "dpad", x: 4, y: 3, w: 1, h: 3 },
    { type: "label", x: 0, y: 0, w: 4, h: 1, text: "Hold A to start" },
  ],
  keys: { Space: "BUTTON_A" },
};
const parse = (o: unknown) => parseLayout(JSON.stringify(o));
const withWidget = (w: object) => parse({ version: 1, widgets: [w] });

describe("parseLayout", () => {
  it("parses the spec example without warnings", () => {
    const r = parse(example) as any;
    expect(r.error).toBeUndefined();
    expect(r.warnings).toEqual([]);
    expect(r.layout.widgets).toHaveLength(5);
  });

  it.each([
    ["unknown type", { type: "knob", x: 0, y: 0, w: 1, h: 1 }, /widgets\[0\].*knob/],
    ["joystick with a button input", { type: "joystick", x: 0, y: 0, w: 2, h: 2, axes: ["BUTTON_A", "Y1"] }, /widgets\[0\].*axis/],
    ["unknown input name", { type: "button", x: 0, y: 0, w: 1, h: 1, input: "NOPE" }, /widgets\[0\].*NOPE/],
    ["outside the grid", { type: "label", x: 11, y: 0, w: 2, h: 1, text: "x" }, /widgets\[0\].*outside/],
  ])("errors with the widget index: %s", (_n, w, re) => {
    const r = withWidget(w) as any;
    expect(r.error).toMatch(re);
  });

  it("reports the index of a later widget", () => {
    const r = parse({ version: 1, widgets: [{ type: "dpad", x: 0, y: 0, w: 1, h: 1 }, { type: "nope", x: 0, y: 0, w: 1, h: 1 }] }) as any;
    expect(r.error).toMatch(/widgets\[1\]/);
  });

  it("rejects files over 8 KB, wrong versions and invalid JSON", () => {
    expect((parseLayout(JSON.stringify({ version: 1, widgets: [], pad: "x".repeat(9000) })) as any).error).toMatch(/larger/);
    expect((parse({ version: 2, widgets: [] }) as any).error).toMatch(/version/);
    expect((parseLayout("{") as any).error).toMatch(/JSON/);
  });

  it("warns about overlaps, unknown fields and readout widgets (skipped)", () => {
    const r = parse({
      version: 1,
      widgets: [
        { type: "dpad", x: 0, y: 0, w: 2, h: 2, color: "red" },
        { type: "abxy", x: 1, y: 1, w: 2, h: 2 },
        { type: "readout", x: 5, y: 5, w: 1, h: 1 },
      ],
    }) as any;
    expect(r.layout.widgets).toHaveLength(2);
    expect(r.warnings.join("|")).toMatch(/overlap/);
    expect(r.warnings.join("|")).toMatch(/color/);
    expect(r.warnings.join("|")).toMatch(/readout/);
  });
});

describe("DEFAULT_LAYOUT", () => {
  it("round-trips through JSON and parseLayout without warnings", () => {
    const r = parseLayout(JSON.stringify(DEFAULT_LAYOUT)) as any;
    expect(r.warnings).toEqual([]);
    expect(r.layout).toEqual(DEFAULT_LAYOUT);
  });

  it("reaches all 18 inputs", () => {
    expect([...layoutInputs(DEFAULT_LAYOUT)].sort()).toEqual([...INPUTS].sort());
  });

  it("has no overlaps and uses the #134 sizes", () => {
    const r = parseLayout(JSON.stringify(DEFAULT_LAYOUT)) as any;
    expect(r.warnings).toEqual([]);
    for (const w of DEFAULT_LAYOUT.widgets) {
      if (w.type === "joystick") expect(w.w).toBe(3);
      if (w.type === "dpad" || w.type === "abxy") expect([w.w, w.h]).toEqual([3, 3]);
    }
  });
});

// Named inputs, slider range, button icon and the gamepad map (issue #97).
import { layoutNamedInputs } from "../../../web/src/control/layout";

describe("named inputs (issue #97)", () => {
  const named = {
    version: 1,
    widgets: [
      { type: "button", x: 0, y: 0, w: 2, h: 1, input: "$lights", icon: "lightbulb", mode: "toggle" },
      { type: "slider", x: 2, y: 0, w: 4, h: 1, input: "$arm", range: [0, 180] },
    ],
    keys: { KeyL: "$lights" },
    gamepad: { "buttons[4]": "$lights", "axes[2]": "$arm" },
  };

  it("accepts named inputs, range, icon and gamepad; layoutNamedInputs collects them all", () => {
    const r = parse(named);
    expect("layout" in r).toBe(true);
    if ("layout" in r) expect([...layoutNamedInputs(r.layout)].sort()).toEqual(["$arm", "$lights"]);
  });

  it("rejects a malformed name with the widget index", () => {
    expect(withWidget({ type: "button", x: 0, y: 0, w: 1, h: 1, input: "$1bad" })).toEqual({ error: expect.stringMatching(/widgets\[0\]/) });
  });

  it("rejects range on a standard axis and an empty range", () => {
    expect(withWidget({ type: "slider", x: 0, y: 0, w: 1, h: 1, input: "Y2", range: [0, 1] })).toHaveProperty("error");
    expect(withWidget({ type: "slider", x: 0, y: 0, w: 1, h: 1, input: "$a", range: [1, 1] })).toHaveProperty("error");
  });

  it("rejects bad gamepad keys", () => {
    const base = { version: 1, widgets: [{ type: "label", x: 0, y: 0, w: 1, h: 1, text: "x" }] };
    expect(parse({ ...base, gamepad: { "buttons[17]": "$a" } })).toHaveProperty("error");
    expect(parse({ ...base, gamepad: { "axes[4]": "$a" } })).toHaveProperty("error");
  });

  it("warns about an unknown icon and ignores it", () => {
    const r = withWidget({ type: "button", x: 0, y: 0, w: 1, h: 1, input: "BUTTON_A", icon: "nope" });
    expect("layout" in r && r.warnings.length).toBeGreaterThan(0);
  });
});
