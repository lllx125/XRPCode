import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InputState } from "../../../web/src/control/input-state";
import { inputIndex } from "../../../web/src/control/inputs";
import { attachGamepads } from "../../../web/src/control/gamepad-api";

/** A fake standard-mapping pad (17 buttons, 4 axes) that tests mutate between frames. */
const pad = {
  id: "Fake Pad",
  connected: true,
  buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
  axes: [0, 0, 0, 0],
};
let frames: Array<() => void> = [];
const runFrame = () => {
  const f = frames;
  frames = [];
  f.forEach((cb) => cb());
};

beforeEach(() => {
  frames = [];
  pad.buttons.forEach((b) => ((b.pressed = false), (b.value = 0)));
  pad.axes.fill(0);
  (navigator as any).getGamepads = () => [pad];
  vi.stubGlobal("requestAnimationFrame", (cb: () => void) => (frames.push(cb), frames.length));
});
afterEach(() => vi.unstubAllGlobals());

describe("attachGamepads", () => {
  it("drives the standard inputs by default", () => {
    const s = new InputState();
    const h = attachGamepads(s);
    pad.buttons[4].pressed = true;
    pad.buttons[4].value = 1;
    runFrame();
    expect(s.values()[inputIndex("BUMPER_L")]).toBe(1);
    h.detach();
  });

  it("setMap routes remapped controls to named inputs and away from the standard ones", () => {
    const s = new InputState();
    s.defineNamed("lights", 0);
    s.defineNamed("arm", 0);
    const h = attachGamepads(s);
    h.setMap({ "buttons[4]": "$lights", "axes[2]": "$arm" });
    pad.buttons[4].pressed = true;
    pad.buttons[4].value = 1;
    pad.axes[2] = 0.5;
    runFrame();
    expect(s.namedValues().get("lights")).toBe(1);
    expect(s.namedValues().get("arm")).toBeCloseTo(0.5);
    expect(s.values()[inputIndex("BUMPER_L")]).toBe(0);
    expect(s.values()[inputIndex("X2")]).toBe(0);
    h.detach();
  });
});
