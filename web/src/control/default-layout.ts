// The built-in "Default gamepad" entry of the layout dropdown (see specs/control-panel.md).
// Written in the same JSON format as user panels so "New panel from default" can copy it.
import type { PanelLayout } from "./layout";

export const DEFAULT_LAYOUT: PanelLayout = {
  version: 1,
  title: "Default gamepad",
  grid: [12, 6],
  widgets: [
    { type: "button", x: 0, y: 0, w: 2, h: 1, input: "BUMPER_L", label: "LB" },
    { type: "button", x: 2, y: 0, w: 2, h: 1, input: "TRIGGER_L", label: "LT" },
    { type: "button", x: 8, y: 0, w: 2, h: 1, input: "TRIGGER_R", label: "RT" },
    { type: "button", x: 10, y: 0, w: 2, h: 1, input: "BUMPER_R", label: "RB" },
    { type: "joystick", x: 0, y: 1, w: 4, h: 5, axes: ["X1", "Y1"] },
    { type: "joystick", x: 8, y: 1, w: 4, h: 5, axes: ["X2", "Y2"] },
    { type: "button", x: 4, y: 1, w: 2, h: 1, input: "BACK", label: "Back" },
    { type: "button", x: 6, y: 1, w: 2, h: 1, input: "START", label: "Start" },
    { type: "dpad", x: 4, y: 2, w: 2, h: 3 },
    { type: "abxy", x: 6, y: 2, w: 2, h: 3 },
  ],
};
