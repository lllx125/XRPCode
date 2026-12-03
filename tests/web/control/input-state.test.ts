import { describe, expect, it, vi } from "vitest";
import { InputState } from "../../../web/src/control/input-state";

describe("InputState", () => {
  it("the largest magnitude wins; ties go to touch, then gamepad, then keys", () => {
    const s = new InputState();
    s.set("keys", 0, -1);
    s.set("touch", 0, 0.5);
    expect(s.values()[0]).toBe(-1);
    s.set("gamepad", 0, 1);
    s.set("keys", 0, 1);
    s.set("touch", 0, -1);
    expect(s.values()[0]).toBe(-1); // touch beats the equal-magnitude gamepad
  });

  it("reset(source) only clears that source", () => {
    const s = new InputState();
    s.set("touch", 4, 1);
    s.set("keys", 5, 1);
    s.reset("touch");
    expect(s.values()[4]).toBe(0);
    expect(s.values()[5]).toBe(1);
    s.resetAll();
    expect(s.values().every((v) => v === 0)).toBe(true);
  });

  it("a toggled-on touch value stays until set to 0 again, and onChange fires on changes only", () => {
    const s = new InputState();
    const cb = vi.fn();
    s.onChange(cb);
    s.set("touch", 4, 1);
    s.set("touch", 4, 1);
    expect(cb).toHaveBeenCalledTimes(1);
    s.reset("keys");
    expect(s.values()[4]).toBe(1);
  });
});
