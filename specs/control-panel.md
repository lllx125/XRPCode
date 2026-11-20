# Control Panel

The `/(slug)/control` subpage: a built-in "PestoLink"-style controller for the robot. By default it shows a gamepad layout; a robot can define its own panel with a JSON file `/control_panel.json`. On phones it works as a touch gamepad; on laptops it maps keys and reads physical gamepads (browser Gamepad API).

Input reaches robot programs through the **official** `XRPLib.gamepad.Gamepad` API (`Gamepad.get_default_gamepad()`, `get_value(Gamepad.X1)`, `is_button_pressed(Gamepad.BUTTON_A)`), so existing XRP gamepad programs and Blockly gamepad blocks work unchanged, over USB, Wi-Fi and Bluetooth. Programs can show values on the panel with `xrpcode.panel.show(name, value)` (XRP local).

Decision (2026-11-20, issue #13): custom panels are a declarative JSON file on the robot.

Minimal robot rule (`specs/xrp-local.md`): the panel file is read once when the page opens; input is sent only while the robot program listens, only changed values, at most every 50 ms.

## Relevant code

- `web/src/control/ControlPanel.tsx` (page component)
- `web/src/control/inputs.ts` (input indices and names, value encoding, packet builder)
- `web/src/control/layout.ts` (layout types, `parseLayout`, validation)
- `web/src/control/default-layout.ts` (`DEFAULT_LAYOUT`)
- `web/src/control/input-state.ts` (`InputState`: merges touch, keyboard and gamepad sources)
- `web/src/control/sender.ts` (`ControlSender`: sends packets to the robot)
- `web/src/control/keyboard.ts` (default key map, key source)
- `web/src/control/gamepad-api.ts` (physical gamepad source)
- `web/src/control/PanelCanvas.tsx` (lays widgets out on the grid)
- `web/src/control/widgets/Joystick.tsx`, `Button.tsx`, `Slider.tsx`, `Dpad.tsx`, `Readout.tsx`, `Label.tsx`
- `web/src/control/ProgramBar.tsx` (pick and run a program from the panel)
- `web/src/control/device.ts` (fullscreen, orientation lock, wake lock)
- `docs/control-panel/*.md` (user docs: using the panel, writing `control_panel.json`, `xrpcode.panel.show`)

Tests: `tests/web/control/*.test.ts(x)`.

## Imports

- `RobotSession` from Connection: `readFile`, `listDir`, `run`, `stop`, `running`, `onGamepad`, `onPanelValue`, `sendControl` (see `specs/connection.md` → "Control data channel").
- `CurrentRobot` from Site (`robot` prop), `useTheme()` from Site.
- `xrpcode.panel.show` (robot side) from XRP local, documented here for users.
- "Edit layout" opens a file through the Coding Panel route: navigates to `/(slug)/code?open=/control_panel.json` (Coding Panel opens the `open` query parameter as a tab).

## Implementations

### web/src/control/inputs.ts

Mirrors `XRPLib/gamepad.py` and the official `joystick_wrapper.js` exactly.

- `INPUTS`: the 18 official inputs, index = position:
  `0 X1, 1 Y1, 2 X2, 3 Y2, 4 BUTTON_A, 5 BUTTON_B, 6 BUTTON_X, 7 BUTTON_Y, 8 BUMPER_L, 9 BUMPER_R, 10 TRIGGER_L, 11 TRIGGER_R, 12 BACK, 13 START, 14 DPAD_UP, 15 DPAD_DN, 16 DPAD_L, 17 DPAD_R`.
  `type InputName = typeof INPUTS[number]`; `inputIndex(name): number`.
  - Only these 18 exist: the official `Gamepad` stores exactly 18 values and would fail on a larger index.
- **Value convention** (the official browser's): axes in `[-1, 1]` with screen directions, **up = −1, right = +1** (the robot's `get_value` negates them, so programs see up = +1). Buttons and triggers in `[0, 1]`.
- `quantize(v: number): number`: `Math.round((v + 1) * 127.5)` clamped to 0–255 (official `quantizeFloat`).
- `buildPacket(current: number[], last: number[], tolerance = 0.001): Uint8Array | null`: `[0x55, n, idx, q(value), ...]` for every index whose value changed by more than `tolerance`; `n` = number of following bytes. `null` if nothing changed. (Official `getChangedBytes`.)
- `NEUTRAL: number[]`: 18 zeros.

### web/src/control/layout.ts

The file format of `/control_panel.json` (documented for users in `docs/control-panel/custom-panels.md`).

```json
{
  "version": 1,
  "title": "Line follower",
  "grid": [12, 6],
  "widgets": [
    {"type": "joystick", "x": 0, "y": 1, "w": 4, "h": 4, "axes": ["X1", "Y1"], "label": "Drive"},
    {"type": "button", "x": 9, "y": 2, "w": 2, "h": 2, "input": "BUTTON_A", "label": "Go", "mode": "hold"},
    {"type": "slider", "x": 5, "y": 0, "w": 2, "h": 6, "input": "TRIGGER_R", "orientation": "vertical", "spring": false},
    {"type": "dpad", "x": 4, "y": 3, "w": 3, "h": 3},
    {"type": "readout", "x": 8, "y": 0, "w": 4, "h": 1, "value": "speed", "label": "Speed", "unit": "m/s", "digits": 2},
    {"type": "label", "x": 0, "y": 0, "w": 4, "h": 1, "text": "Hold A to start"}
  ],
  "keys": {"Space": "BUTTON_A"}
}
```

- Types: `interface PanelLayout { version: 1; title?: string; grid: [cols, rows]; widgets: Widget[]; keys?: Record<string, InputName | {input: InputName; value: number}> }` and the `Widget` union below. Coordinates are grid cells (integers, `0 <= x`, `x + w <= cols`, same for `y`); `cols` 4–24, `rows` 3–16; default `grid` `[12, 6]`.
- Widgets:
  - `joystick`: `axes: [InputName, InputName]` (x then y, each must be an axis `X1|Y1|X2|Y2`), optional `label`. Springs back to center on release.
  - `button`: `input` (any input), `label`, `mode: "hold" | "toggle"` (default `hold`), optional `color` (CSS color).
  - `slider`: `input`; range `[-1, 1]` for axes, `[0, 1]` for buttons/triggers; `orientation: "horizontal" | "vertical"` (default by aspect ratio), `spring: boolean` (default `false`; `true` returns to 0 on release).
  - `dpad`: `inputs?: [up, down, left, right]` (default the four `DPAD_*`).
  - `readout`: `value: string` (the name given to `xrpcode.panel.show`), `label?`, `unit?`, `digits?` (numbers only; default 2). Shows "—" until a value arrives.
  - `label`: `text` (≤ 80 characters).
  - `abxy`: no extra fields (see `default-layout.ts`).
- `keys`: extra key bindings (`KeyboardEvent.code` → input, with `value` for axes, default `1` for buttons). They override the defaults for those keys.
- `parseLayout(text: string): {layout: PanelLayout; warnings: string[]} | {error: string}`:
  - Invalid JSON, wrong `version`, unknown widget `type`, unknown input names or out-of-grid widgets → `error` (with the widget index and field), shown in the panel with an **Edit layout** button.
  - Overlapping widgets and unknown extra fields → `warnings` (shown in a dismissible banner).
  - File size limit 8 KB (larger → `error`).

### web/src/control/default-layout.ts

- `DEFAULT_LAYOUT: PanelLayout`, the gamepad shown when the robot has no `/control_panel.json`. Grid `[12, 6]`, widgets as `(x, y, w, h)`:
  - `button BUMPER_L (0,0,2,1)`, `button TRIGGER_L (2,0,2,1)`, `button TRIGGER_R (8,0,2,1)`, `button BUMPER_R (10,0,2,1)` (labels LB, LT, RT, RB).
  - `joystick [X1, Y1] (0,1,4,5)`, `joystick [X2, Y2] (8,1,4,5)`.
  - `button BACK (4,1,2,1)`, `button START (6,1,2,1)`.
  - `dpad (4,2,2,3)`, `abxy (6,2,2,3)`.
- `abxy` is a widget type of its own (accepted in user files too): four round buttons in a diamond, Y top, X left, B right, A bottom, inputs fixed to `BUTTON_A/B/X/Y`.
- User preference `localStorage["xrpcode.control.default"] = "gamepad" | "none"` (Settings menu in the panel). `none` shows an empty panel with "This robot has no control panel. Create one", for robots without a file.
- A file containing `{"version": 1, "widgets": []}` also shows nothing (a robot can opt out).

### web/src/control/input-state.ts

- `class InputState`: holds one 18-value array per source (`"touch"`, `"keys"`, `"gamepad"`).
  - `set(source, index, value)`, `reset(source)`, `resetAll()`.
  - `values(): number[]`: per index, the value with the largest magnitude among the sources (ties: touch, then gamepad, then keys). This lets a phone user and a laptop keyboard both work without fighting over neutral values.
  - `onChange(cb)`.
- `toggle` buttons keep their value in the touch source until tapped again.

### web/src/control/keyboard.ts

- `DEFAULT_KEYS` (official IDE mapping): `KeyA/KeyD` → `X1` −1/+1, `KeyW/KeyS` → `Y1` −1/+1, `KeyJ/KeyL` → `X2` −1/+1, `KeyI/KeyK` → `Y2` −1/+1, `Digit1`–`Digit8` → `BUTTON_A, BUTTON_B, BUTTON_X, BUTTON_Y, BUMPER_L, BUMPER_R, TRIGGER_L, TRIGGER_R`, `Digit9` → `BACK`, `Digit0` → `START`, arrow keys → `DPAD_*`.
- `attachKeyboard(state: InputState, keys: KeyMap): () => void`: `keydown`/`keyup` on `window`; ignores events whose target is an input/textarea/contenteditable; ignores auto-repeat; `preventDefault` for mapped keys (no page scroll). Releasing one of two opposite keys while the other is held restores the held one's value.
- The panel shows a "Keyboard" legend (toggle) listing the active bindings.

### web/src/control/gamepad-api.ts

- `attachGamepads(state: InputState): () => void`: listens to `gamepadconnected` / `gamepaddisconnected`; while a gamepad is connected and the page is visible, polls `navigator.getGamepads()` with `requestAnimationFrame` and maps the **standard mapping** exactly as the official IDE: `axes[0..3]` → `X1, Y1, X2, Y2`; `buttons[0..9]` → `A, B, X, Y, BUMPER_L, BUMPER_R, TRIGGER_L, TRIGGER_R, BACK, START`; `buttons[12..15]` → `DPAD_UP, DPAD_DN, DPAD_L, DPAD_R`. Axis values with magnitude < 0.08 are treated as 0 (dead zone).
- Shows the connected gamepad's name in the panel header.

### web/src/control/sender.ts

- `class ControlSender`
  - `constructor(session: RobotSession, state: InputState)`.
  - Subscribes to `session.onGamepad`. While active, every 50 ms: `buildPacket(state.values(), lastSent)`; if not `null`, `await session.sendControl(packet)` and update `lastSent` (only after the send resolves; a send in progress skips the tick).
  - When the gamepad becomes active: `lastSent = NEUTRAL` filled with a value that forces a full packet (every index is sent once, so the robot starts from the panel's real state).
  - **Safety**: on `visibilitychange` to hidden, window `blur`, `pagehide`, or `dispose()`: `state.resetAll()` and send one neutral packet immediately (if active), so a robot never keeps driving after the user leaves the panel.
  - `dispose()`.
- The panel shows the listening state: "Robot is listening" (green) while active; otherwise "Run a program that uses the gamepad".

### web/src/control/ControlPanel.tsx

- `<ControlPanel robot: CurrentRobot>`.
- On mount (and **Reload layout**): if `robot.session` exists and not running, `session.readFile("/control_panel.json")`; a missing file → default layout. If a program is running (commands are refused while running), uses the layout cached in `localStorage["xrpcode.control.layout." + robotId]` from the last read, else the default. A successful read updates the cache.
- Renders: header (title, listening state, gamepad name, keyboard legend toggle, menu: Reload layout, Edit layout, Create from default, Default panel preference, Fullscreen), `<ProgramBar>`, `<PanelCanvas>`.
  - **Create from default**: writes `DEFAULT_LAYOUT` as formatted JSON to `/control_panel.json` (asks before overwriting), then opens it like Edit layout.
- Creates one `InputState`, attaches keyboard (with the layout's `keys`) and gamepads, and one `ControlSender` per session; disposes them on unmount or when the session changes.
- Readouts: subscribes to `session.onPanelValue` and keeps the latest value per name.
- Without a session: widgets are shown disabled with "Connect to control the robot".

### web/src/control/PanelCanvas.tsx and widgets

- `<PanelCanvas layout state values>`: a CSS grid with `grid` columns × rows, scaled to fit the available area while keeping square cells; centered with empty margins.
- All widgets use Pointer Events with `setPointerCapture`, so several fingers can use different widgets at once (multi-touch). `touch-action: none` on the canvas. Each widget writes to the `touch` source of `InputState`.
- `Joystick`: knob follows the pointer within a circle; value = offset / radius per axis, clamped to the unit circle; release → 0, 0.
- `Button`: pressed style while held; `toggle` mode flips on pointer down.
- `Slider`: thumb along the track; `spring` returns to 0 on release.
- `Dpad`: four zones; a pointer in a diagonal corner presses the two adjacent directions.
- `Readout`: label, value (numbers formatted with `digits`), unit.
- `Label`: static text.
- Widgets are large enough for thumbs: minimum 44 × 44 CSS px; below that, the canvas shows "Rotate your phone or enlarge the window".

### web/src/control/ProgramBar.tsx

- For phones (no Code page needed): a dropdown of the `.py` and `.blocks` files in `/` (one `listDir("/")` when the panel opens, refreshed with a button), plus **Run** / **Stop** (`session.run(path, output → last 3 lines shown under the bar)`, `session.stop()`).
- Remembers the last chosen program per robot in `localStorage`.

### web/src/control/device.ts

- `enterControlMode(el)`: on a user tap, `el.requestFullscreen()`, then `screen.orientation.lock("landscape")` (ignored where unsupported, e.g. iOS), and `navigator.wakeLock.request("screen")` (re-requested when the page becomes visible again). `exitControlMode()` releases them.
- On mobile (`env.mobile`), the panel shows a **Start controller** button that calls `enterControlMode`.

### docs/control-panel/

- `index.md`: using the panel (touch, keyboard legend, physical gamepads, the listening state, safety stop when leaving the page).
- `custom-panels.md`: the `control_panel.json` format above, with the default layout as a starting point, and the matching XRPLib calls (`get_value(Gamepad.X1)` returns up = +1).
- `show-values.md`: `from xrpcode import panel; panel.show("speed", v)`, rate limit (10 per second per name), and that values appear only on the Control Panel, not in the console.

## Tests

### tests/web/control/inputs.test.ts

- `quantize(-1) === 0`, `quantize(0) === 128`, `quantize(1) === 255`, clamping beyond ±1.
- `buildPacket` matches the official `getChangedBytes` for the same inputs (expected bytes written out by hand from the official algorithm): one changed axis → `[0x55, 2, 0, q]`; nothing changed → `null`.
- Decoding a packet with the robot's formula (`round(v / 127.5 − 1, 2)`) and negating gives up = +1 for `Y1 = −1` (documents the convention).

### tests/web/control/layout.test.ts

- The example file parses without warnings. Each error case reports the widget index: unknown type, joystick with a button input, unknown input name, widget outside the grid, file > 8 KB, wrong version. Overlap → warning. `DEFAULT_LAYOUT` round-trips through `JSON.stringify` + `parseLayout`.
- `DEFAULT_LAYOUT` reaches all 18 inputs and has no overlaps.

### tests/web/control/input-state.test.ts

- Largest magnitude wins across sources; `reset(source)` only clears that source; toggle buttons stay on.

### tests/web/control/keyboard.test.ts

- `KeyW` down → `Y1 = −1`; `KeyW` + `KeyS` then `KeyS` up → `Y1 = −1`; events from an `<input>` are ignored; layout `keys` override defaults.

### tests/web/control/sender.test.ts (fake timers, mock session)

- Nothing is sent before `onGamepad(true)`; then a full packet with all 18 indices; then only changes, at most one per 50 ms tick; a pending send skips ticks.
- `visibilitychange` to hidden sends a neutral packet and resets state. `onGamepad(false)` stops sending.

### tests/web/control/control-panel.test.tsx

- Missing `/control_panel.json` → default layout; a valid file → its widgets; an invalid file → error with Edit layout. While running, the cached layout is used and no `readFile` happens.
- Readout shows the value from `onPanelValue`.
- "Create from default" asks before overwriting an existing file.

### Manual / hardware checks

- With a robot running `XRPExamples` gamepad code: drive with touch on Android Chrome over Bluetooth, on the robot page over Wi-Fi, and with a keyboard and an Xbox controller over USB (app mode). Leaving the page stops the motors.
