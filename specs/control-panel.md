# Control Panel

The `/(slug)/control` subpage: a built-in "PestoLink"-style controller for the robot. By default it shows a gamepad layout; a robot can define its own panel with a JSON file `/control_panel.json`. On phones it works as a touch gamepad; on laptops it maps keys and reads physical gamepads (browser Gamepad API).

Input reaches robot programs through the **official** `XRPLib.gamepad.Gamepad` API (`Gamepad.get_default_gamepad()`, `get_value(Gamepad.X1)`, `is_button_pressed(Gamepad.BUTTON_A)`), so existing XRP gamepad programs and Blockly gamepad blocks work unchanged, over USB, Wi-Fi and Bluetooth. Data travels with the official XPP protocol (Connection → "XPP data channel"; XRPLib ≥ 2.2.1). The input model, XPP variable mapping and keyboard map are ported from XRPWeb `src/managers/joystickmgr.ts` (GPL-3.0). Showing program values on the panel (readouts, graphs) belongs to the Dashboard (issue #21) and is not part of this module yet.

Official parity: XRPWeb's gamepad support (touch-free: keyboard + physical gamepad, listening indicator) is fully covered; the touch panel and custom layouts are additions.

Decision (2026-11-20, issue #13): custom panels are a declarative JSON file on the robot.

Minimal robot rule (`specs/xrp-local.md`): the panel file is read once when the page opens; input is sent only while the robot program listens, only changed values, at most every 50 ms.

## Relevant code

- `web/src/control/ControlPanel.tsx` (page component)
- `web/src/control/ControlBridge.tsx` (`<ControlBridge>`, `useControl()`: keyboard and physical gamepad driving on every subpage)
- `web/src/control/inputs.ts` (input indices and names, XPP variable ids and types, update builder)
- `web/src/control/layout.ts` (layout types, `parseLayout`, validation)
- `web/src/control/default-layout.ts` (`DEFAULT_LAYOUT`)
- `web/src/control/input-state.ts` (`InputState`: merges touch, keyboard and gamepad sources)
- `web/src/control/sender.ts` (`ControlSender`: sends XPP gamepad updates to the robot)
- `web/src/control/keyboard.ts` (default key map, key source)
- `web/src/control/gamepad-api.ts` (physical gamepad source)
- `web/src/control/PanelCanvas.tsx` (lays widgets out on the grid)
- `web/src/control/widgets/Joystick.tsx`, `Button.tsx`, `Slider.tsx`, `Dpad.tsx`, `Abxy.tsx`, `Label.tsx`, `SquareBox.tsx` (`<SquareBox>`: the largest centered square, used by `Joystick`, `Dpad` and `Abxy`)
- `web/src/control/ProgramBar.tsx` (pick and run a program from the panel)
- `web/src/control/device.ts` (fullscreen, orientation lock, wake lock)

Tests: `tests/web/control/*.test.ts(x)`.

## Imports

- `RobotSession` from Connection (`@xrpcode/core`): `readFile`, `listDir`, `run`, `stop`, `running`, `xppActive`, `onXpp`, `onXppActive`, `sendXpp`; `XppMessage`, `XPP_STANDARD_IDS` from `xpp.ts` (see `specs/connection.md` → "XPP data channel").
- `openUpdatePrompt(robotId, reason)` and `isVersionNewer` from Robot setup (`web/src/robot-setup/`), to ask for an XRPLib update when the robot's library has no XPP (Site mounts `<UpdatePrompt>`).
- `CurrentRobot` from Site (`robot` prop), `useTheme()` from Site.
- "Edit layout" opens a file through the Coding Panel route: navigates to `/(slug)/code?open=/control_panel.json` (Coding Panel opens the `open` query parameter as a tab).

## Implementations

UI strings follow Site's i18n rule (`specs/site.md` → `web/src/site/i18n.ts`): keys under `xrpcode.control.*`.

### web/src/control/inputs.ts

Mirrors the official `XRPLib/gamepad.py` and XRPWeb `joystickmgr.ts` exactly.

- `INPUTS`: the 18 official inputs, index = position:
  `0 X1, 1 Y1, 2 X2, 3 Y2, 4 BUTTON_A, 5 BUTTON_B, 6 BUTTON_X, 7 BUTTON_Y, 8 BUMPER_L, 9 BUMPER_R, 10 TRIGGER_L, 11 TRIGGER_R, 12 BACK, 13 START, 14 DPAD_UP, 15 DPAD_DN, 16 DPAD_L, 17 DPAD_R`.
  `type InputName = typeof INPUTS[number]`; `inputIndex(name): number`.
  - Only these 18 exist: the official `Gamepad` stores exactly 18 values and would fail on a larger index.
- **Value convention** (the official browser's): axes in `[-1, 1]` with screen directions, **up = −1, right = +1** (the robot's `get_value` negates them, so programs see up = +1). Buttons and triggers in `[0, 1]`.
- `xppId(index) = index + 1` (`$gamepad.x1` = 1 … `$gamepad.dpad_r` = 18); `GAMEPAD_ENABLED_ID = 19`. `xppType(index)`: `FLOAT` for the four axes, `INT` for the other 14 (the robot registers buttons, bumpers, **triggers** and the D-pad as int 0/1, so triggers are on/off over XPP; values are rounded).
- `buildUpdate(current: number[], last: number[], tolerance = 0.001): XppMessage | null`: a `var_update` with `{id: xppId(i), type: xppType(i), value}` for every index whose value changed by more than `tolerance`; `null` if nothing changed. (XRPWeb `getChangedBytes`.)
- `NEUTRAL: number[]`: 18 zeros.

### web/src/control/layout.ts

The file format of `/control_panel.json`.

```json
{
  "version": 1,
  "title": "Line follower",
  "grid": [12, 6],
  "widgets": [
    {"type": "joystick", "x": 0, "y": 1, "w": 4, "h": 4, "axes": ["X1", "Y1"], "label": "Drive"},
    {"type": "button", "x": 9, "y": 2, "w": 2, "h": 2, "input": "BUTTON_A", "label": "Go", "mode": "hold"},
    {"type": "slider", "x": 5, "y": 0, "w": 2, "h": 6, "input": "Y2", "orientation": "vertical", "spring": false},
    {"type": "dpad", "x": 4, "y": 3, "w": 3, "h": 3},
    {"type": "label", "x": 0, "y": 0, "w": 4, "h": 1, "text": "Hold A to start"}
  ],
  "keys": {"Space": "BUTTON_A"}
}
```

- Types: `interface PanelLayout { version: 1; title?: string; grid: [cols, rows]; widgets: Widget[]; keys?: Record<string, InputName | {input: InputName; value: number}> }` and the `Widget` union below. Coordinates are grid cells (integers, `0 <= x`, `x + w <= cols`, same for `y`); `cols` 4–24, `rows` 3–16; default `grid` `[12, 6]`.
- Widgets:
  - `joystick`: `axes: [InputName, InputName]` (x then y, each must be an axis `X1|Y1|X2|Y2`), optional `label`. Springs back to center on release.
  - `button`: `input` (any input), `label`, `mode: "hold" | "toggle"` (default `hold`), optional `color` (CSS color).
  - `slider`: `input` must be an axis (`X1|Y1|X2|Y2`; other inputs are on/off over XPP); range `[-1, 1]`; `orientation: "horizontal" | "vertical"` (default by aspect ratio), `spring: boolean` (default `false`; `true` returns to 0 on release).
  - `dpad`: `inputs?: [up, down, left, right]` (default the four `DPAD_*`).
  - `readout` is reserved for the Dashboard (issue #21): files containing it get a warning and the widget is skipped.
  - `label`: `text` (≤ 80 characters).
  - `abxy`: no extra fields (see `default-layout.ts`).
- `keys`: extra key bindings (`KeyboardEvent.code` → input, with `value` for axes, default `1` for buttons). They override the defaults for those keys.
- `layoutInputs(layout): Set<InputName>` lists the inputs a layout can reach.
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
- `buildKeyMap(layoutKeys?): KeyMap` (defaults plus layout overrides) and `describeKeys(keys): string[]` (legend lines). `attachKeyboard(state: InputState, keys: KeyMap): () => void`: `keydown`/`keyup` on `window`; ignores events whose target is an input/textarea/contenteditable; ignores auto-repeat; `preventDefault` for mapped keys (no page scroll). Releasing one of two opposite keys while the other is held restores the held one's value.
- The panel shows a "Keyboard" legend (toggle) listing the active bindings.

### web/src/control/gamepad-api.ts

- `attachGamepads(state: InputState, onName?: (name: string | null) => void): () => void` (`onName` reports the connected gamepad's name, `null` when none): listens to `gamepadconnected` / `gamepaddisconnected`; while a gamepad is connected and the page is visible, polls `navigator.getGamepads()` with `requestAnimationFrame` and maps the **standard mapping** exactly as the official IDE: `axes[0..3]` → `X1, Y1, X2, Y2`; `buttons[0..9]` → `A, B, X, Y, BUMPER_L, BUMPER_R, TRIGGER_L, TRIGGER_R, BACK, START`; `buttons[12..15]` → `DPAD_UP, DPAD_DN, DPAD_L, DPAD_R`. Axis values with magnitude < 0.08 are treated as 0 (dead zone).
- Shows the connected gamepad's name in the panel header.

### web/src/control/sender.ts

- `class ControlSender`
  - `constructor(session: RobotSession, state: InputState)`.
  - **Listening** (XRPWeb behavior): on `session.onXppActive(true)` (PROGRAM_START), sends `{type: "subscribe", id: GAMEPAD_ENABLED_ID, rateHz: 1}`. The robot reports `$gamepad.enabled` in `var_update` messages (`session.onXpp`); the sender is **listening** while the latest value is `true`. `onXppActive(false)` or `enabled = false` stops listening (and, on PROGRAM_END, sends `unsubscribe` for id 19 if the session is still active).
  - While listening, every 50 ms: `buildUpdate(state.values(), lastSent)`; if not `null`, `await session.sendXpp(msg)` and update `lastSent` (only after the send resolves; a send in progress skips the tick).
  - When listening starts: `lastSent` is filled with a value that forces a full update (every index is sent once, so the robot starts from the panel's real state).
  - **Safety**: on `visibilitychange` to hidden, window `blur`, `pagehide`, or `dispose()`: `state.resetAll()` and send one all-neutral update immediately (if listening), so a robot never keeps driving after the user leaves the panel.
  - **Old library**: if a program runs (`session.running`) for 3 s without PROGRAM_START while the robot's `info().xrplib` is missing or below `2.2.1` (`isVersionNewer("2.2.1", xrplib)`), calls `onOldLibrary` listeners once per run (`onOldLibrary(cb): () => void`). The sender has no UI.
  - `dispose()`.
- The panel shows the listening state: "Robot is listening" (green) while active; otherwise "Run a program that uses the gamepad".

### web/src/control/ControlBridge.tsx

Official parity: in XRPWeb, a running gamepad program can be driven with the keyboard or a physical gamepad from anywhere in the IDE (e.g. right after pressing Run in the editor). Here the same works on every robot subpage.

- `<ControlBridge robot: CurrentRobot>{children}</ControlBridge>`: mounted by Site around the robot subpages (`routes/robot.tsx`) and by the robot-page bundle. For the current session it owns one `InputState`, attaches the keyboard (default keys; the layout's `keys` once the Control Panel has loaded a layout) and physical gamepads, and one `ControlSender`. Disposes them when the session changes. On the sender's `onOldLibrary`, calls Robot setup's `openUpdatePrompt(robotId, "xpp")` (the prompt then says "This robot's XRPLib is too old for the Control Panel" above its **Update now** / **Later** buttons); at most once per robot per browser session.
- `useControl(): {state: InputState; listening: boolean; gamepadName: string | null; setLayoutKeys(keys)}`: used by `<ControlPanel>` (adds the touch source to the same `InputState`) and by Site's top bar (a gamepad icon while listening, as XRPWeb shows).
- Keys typed into an editor, input or contenteditable are never used for driving (`keyboard.ts` rule), so the Code subpage stays usable while a program listens.

### web/src/control/ControlPanel.tsx

- `<ControlPanel robot: CurrentRobot>`.
- On mount (and **Reload layout**): if `robot.session` exists and not running, `session.readFile("/control_panel.json")`; a missing file → default layout. If a program is running (commands are refused while running), uses the layout cached in `localStorage["xrpcode.control.layout." + robotId]` from the last read, else the default. A successful read updates the cache.
- Renders: header (title, listening state, gamepad name, **Full screen** button, keyboard legend toggle, menu: Reload layout, Edit layout, Create from default, Default panel preference), `<ProgramBar>`, `<PanelCanvas>`.
  - **Create from default**: writes `DEFAULT_LAYOUT` as formatted JSON to `/control_panel.json` (asks before overwriting), then opens it like Edit layout.
- Uses `useControl()` (no own sender): widgets write to its `InputState` `touch` source; a loaded layout's `keys` are passed with `setLayoutKeys` and cleared on unmount.
- Without a session: widgets are shown disabled with "Connect to control the robot".
- **Full screen** (decisions 2026-12-09, issues #78 and #76): a **Full screen** button (`aria-label="Full screen"`, `Maximize` icon, label text hidden on narrow screens) in the header on all devices (laptop, tablet, phone). It is also offered by `<PanelCanvas>` when the canvas is too small (see below).
  - Entering (from a user tap): sets the `fullScreen` state, then calls `enterControlMode(root)` (browser Fullscreen API on the panel root, landscape lock where allowed, wake lock).
  - While `fullScreen`: the panel root is a CSS overlay (`fixed inset-0 z-50`, `bg-bg`) so it covers the site's top bar, tab bar and banners even where the Fullscreen API is missing (iOS Safari); the header, keyboard legend, notices, warning banner, `<ProgramBar>` and the "Connect to control the robot" line are not rendered; only the canvas (or the empty / error view) fills the viewport. One small floating **Exit full screen** button (`aria-label="Exit full screen"`, `Minimize` icon, `absolute top-2 left-1/2 -translate-x-1/2`, top center so it does not cover the default layout's widgets, which sit in the side and lower parts).
  - Leaving: the Exit button, `Escape` (keydown on `window`), or the browser leaving fullscreen (`fullscreenchange` with `document.fullscreenElement === null` after the panel had been the fullscreen element) clear `fullScreen` and call `exitControlMode()`. Unmounting the panel while full screen also calls `exitControlMode()`.
  - The running program, the `InputState` and the sender are not touched by entering or leaving.
- **Immersive** (`useImmersive().immersive`, a landscape phone, see `specs/site.md`): the header is compact (`py-1`, no title) and has a **Show navigation** button (`aria-label="Show navigation"`, `PanelTop` icon) calling `showNavigation()`; the Stop button of the program bar stays available since the top bar is hidden.

### web/src/control/PanelCanvas.tsx and widgets

- `<PanelCanvas layout state values>`: a CSS grid with `grid` columns × rows, scaled to fit the available area while keeping square cells; centered with empty margins. The canvas takes the remaining height of the Control page (`flex-1 min-h-0`; the page itself is `h-full` inside Site's full-height shell), so the whole panel is visible without scrolling.
  - **Laptops** (decision 2026-12-03, issue #57): when `isMobileDevice()` is false, the cell size is capped at `MAX_DESKTOP_CELL_PX = 72` (the default 12 × 6 gamepad is then at most 864 × 432 px) and the grid sits on a controller-like card (`card`, rounded, padded, soft shadow), centered. Phones are not capped (the panel fills the screen).
  - `Joystick`, `Dpad` and `Abxy` draw in the largest centered **square** of their cell area (CSS container units: the widget's box has `container-type: size`, the inner square is `min(100cqw, 100cqh)` on each side), so the joystick base and the buttons stay round instead of stretching with a non-square widget.
- All widgets use Pointer Events with `setPointerCapture`, so several fingers can use different widgets at once (multi-touch). `touch-action: none` on the canvas. Each widget writes to the `touch` source of `InputState`.
- `Joystick`: knob follows the pointer within a circle; value = offset / radius per axis, clamped to the unit circle; release → 0, 0.
- `Button`: pressed style while held; `toggle` mode flips on pointer down.
- `Slider`: thumb along the track; `spring` returns to 0 on release.
- `Dpad`: four zones; a pointer in a diagonal corner presses the two adjacent directions.
- `Label`: static text.
- Widgets are large enough for thumbs: minimum `MIN_CELL_PX = 44` CSS px per cell. Below that (issue #76), the canvas shows, instead of the grid, a **Full screen** button (`btn btn-primary`, `Maximize` icon) that calls the `onFullScreen` prop (the panel's full-screen entry, which also asks for landscape). When `onFullScreen` is not given (already full screen), it shows the text "Enlarge the window or rotate your phone".
- Props: `<PanelCanvas layout state values disabled? onFullScreen?: () => void>`.


### web/src/control/ProgramBar.tsx

- For phones (no Code page needed): a dropdown of the `.py` and `.blocks` files in `/` (one `listDir("/")` when the panel opens, refreshed with a button), plus **Run** / **Stop** (`session.run(path, output → last 3 lines shown under the bar)`, `session.stop()`).
- Remembers the last chosen program per robot in `localStorage`.

### web/src/control/device.ts

- `enterControlMode(el)`: on a user tap, `el.requestFullscreen()`, then `screen.orientation.lock("landscape")` (ignored where unsupported, e.g. iOS), and `navigator.wakeLock.request("screen")` (re-requested when the page becomes visible again). `exitControlMode()` releases them.
- `isMobileDevice()`: user-agent check (Android/iOS/Mobile). Used for the laptop cell cap; the old phone-only **Start controller** button is replaced by the **Full screen** button on all devices (issue #78).

## Tests

### tests/web/control/inputs.test.ts

- `buildUpdate` with one changed axis encodes (through `encodeXpp`) to the same bytes as XRPWeb `getChangedBytes` (`AA 55 02 07 01 01 02 <float32 LE> 55 AA` for `X1`); a changed button is an int32 0/1; nothing changed → `null`.
- Decoding with the official `puppet.py` rules and the `get_value` negation gives up = +1 for `Y1 = −1` (documents the convention).

### tests/web/control/layout.test.ts

- The example file parses without warnings. Each error case reports the widget index: unknown type, joystick with a button input, unknown input name, widget outside the grid, file > 8 KB, wrong version. Overlap → warning. `DEFAULT_LAYOUT` round-trips through `JSON.stringify` + `parseLayout`.
- `DEFAULT_LAYOUT` reaches all 18 inputs and has no overlaps.

### tests/web/control/input-state.test.ts

- Largest magnitude wins across sources; `reset(source)` only clears that source; toggle buttons stay on.

### tests/web/control/keyboard.test.ts

- `KeyW` down → `Y1 = −1`; `KeyW` + `KeyS` then `KeyS` up → `Y1 = −1`; events from an `<input>` are ignored; layout `keys` override defaults.

### tests/web/control/sender.test.ts (fake timers, mock session)

- PROGRAM_START → one `subscribe` for id 19; nothing else is sent until a `var_update` with id 19 = `true`; then a full update with all 18 ids; then only changes, at most one per 50 ms tick; a pending send skips ticks.
- `visibilitychange` to hidden sends an all-neutral update and resets state. `enabled = false` or `onXppActive(false)` stops sending.
- With `info().xrplib = "2.1.4"` and no PROGRAM_START within 3 s of a run, the update message appears.

### tests/web/control/control-panel.test.tsx

- Missing `/control_panel.json` → default layout; a valid file → its widgets; an invalid file → error with Edit layout. While running, the cached layout is used and no `readFile` happens.
- A layout with a `readout` widget loads with a warning and without that widget.
- "Create from default" asks before overwriting an existing file.
- Full screen: clicking **Full screen** hides the header (no `Menu` button) and the program bar, shows **Exit full screen**, and calls `requestFullscreen` on the panel root (mocked); clicking **Exit full screen** or pressing `Escape` restores the header; a `fullscreenchange` event with `document.fullscreenElement` back to `null` also restores it.
- With the canvas measured too small (mocked `getBoundingClientRect` + `ResizeObserver`), a **Full screen** button replaces the grid and enters full screen when clicked.

### Manual / hardware checks

- With a robot running `XRPExamples` gamepad code: drive with touch on Android Chrome over Bluetooth, on the robot page over Wi-Fi, and with a keyboard and an Xbox controller over USB (app mode). Leaving the page stops the motors.
