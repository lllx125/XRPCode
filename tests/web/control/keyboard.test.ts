import { afterEach, describe, expect, it } from "vitest";
import { InputState } from "../../../web/src/control/input-state";
import { inputIndex } from "../../../web/src/control/inputs";
import { attachKeyboard, buildKeyMap } from "../../../web/src/control/keyboard";

const key = (type: "keydown" | "keyup", code: string, target: EventTarget = window) =>
  target.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true }));

let detach: () => void = () => {};
afterEach(() => detach());

function setup(layoutKeys?: Parameters<typeof buildKeyMap>[0]) {
  const state = new InputState();
  detach = attachKeyboard(state, buildKeyMap(layoutKeys));
  return state;
}

describe("keyboard", () => {
  it("KeyW drives Y1 to -1 and releasing restores 0", () => {
    const s = setup();
    key("keydown", "KeyW");
    expect(s.values()[inputIndex("Y1")]).toBe(-1);
    key("keyup", "KeyW");
    expect(s.values()[inputIndex("Y1")]).toBe(0);
  });

  it("releasing one of two opposite keys restores the held one", () => {
    const s = setup();
    key("keydown", "KeyW");
    key("keydown", "KeyS");
    expect(s.values()[inputIndex("Y1")]).toBe(1);
    key("keyup", "KeyS");
    expect(s.values()[inputIndex("Y1")]).toBe(-1);
  });

  it("ignores events from an input element", () => {
    const s = setup();
    const input = document.createElement("input");
    document.body.append(input);
    key("keydown", "KeyW", input);
    expect(s.values()[inputIndex("Y1")]).toBe(0);
    input.remove();
  });

  it("layout keys override the defaults", () => {
    const s = setup({ KeyW: "BUTTON_A", Space: { input: "X2", value: 0.5 } });
    key("keydown", "KeyW");
    key("keydown", "Space");
    expect(s.values()[inputIndex("BUTTON_A")]).toBe(1);
    expect(s.values()[inputIndex("Y1")]).toBe(0);
    expect(s.values()[inputIndex("X2")]).toBe(0.5);
  });
});

describe("named key bindings (issue #97)", () => {
  it("a key bound to $lights drives the named value while held", () => {
    const s = setup({ KeyL: "$lights" });
    s.defineNamed("lights", 0);
    key("keydown", "KeyL");
    expect(s.namedValues().get("lights")).toBe(1);
    key("keyup", "KeyL");
    expect(s.namedValues().get("lights")).toBe(0);
  });
});
