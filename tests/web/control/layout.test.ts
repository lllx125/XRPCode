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
});
