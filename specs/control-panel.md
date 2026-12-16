# Control Panel

The `/(slug)/control` subpage: a built-in "PestoLink"-style controller for the robot. By default it shows a gamepad layout; a robot can hold any number of its own panels as JSON files `/panels/<name>.json`, picked from a **layout dropdown** (issue #97). On phones it works as a touch gamepad; on laptops it maps keys and reads physical gamepads (browser Gamepad API).

Input reaches robot programs through the **official** `XRPLib.gamepad.Gamepad` API (`Gamepad.get_default_gamepad()`, `get_value(Gamepad.X1)`, `is_button_pressed(Gamepad.BUTTON_A)`), so existing XRP gamepad programs and Blockly gamepad blocks work unchanged, over USB, Wi-Fi and Bluetooth. Data travels with the official XPP protocol (Connection → "XPP data channel"; XRPLib ≥ 2.2.1). The input model, XPP variable mapping and keyboard map are ported from XRPWeb `src/managers/joystickmgr.ts` (GPL-3.0). Showing program values on the panel (readouts, graphs) belongs to the Dashboard (issue #21) and is not part of this module yet.

Official parity: XRPWeb's gamepad support (touch-free: keyboard + physical gamepad, listening indicator) is fully covered; the touch panel and custom layouts are additions.

Decision (2026-11-20, issue #13): custom panels are a declarative JSON file on the robot.

Decisions (2026-12-12, issue #97):
- Any `/panels/<name>.json` on the robot is a registered panel (no registry file). The legacy `/control_panel.json` is listed as one more entry (never moved or rewritten).
- The header's ⋮ menu is replaced by a **layout dropdown**: **None**, **Default gamepad**, then every registered panel by title; the choice is remembered per robot.
- Panels stay declarative JSON built only from our widget library. The layout format stays `version: 1`; the additions below are optional fields, so every existing file stays valid.
- Widgets, keys and a per-panel physical `gamepad` map may target **named inputs** (`"$lights"`): official XPP custom variables (ids ≥ 38) that the robot program declares with the official `XRPLib.puppet` API. This removes the 18-input limit.
- Out of scope: buttons that run Python or start programs (#93).

Minimal robot rule (`specs/xrp-local.md`): the panel files are listed and read once when the page opens (and on **Reload**); input is sent only while the robot program listens, only changed values, at most every 50 ms.

## Relevant code

- `web/src/control/ControlPanel.tsx` (page component)
- `web/src/control/ControlBridge.tsx` (`<ControlBridge>`, `useControl()`: keyboard and physical gamepad driving on every subpage)
- `web/src/control/inputs.ts` (input indices and names, XPP variable ids and types, update builder)
- `web/src/control/layout.ts` (layout types, `parseLayout`, validation, named-input helpers)
- `web/src/control/registry.ts` (lists and reads the robot's panels, cache, remembered selection)
- `web/src/control/LayoutPicker.tsx` (`<LayoutPicker>`: the layout dropdown and editing actions)
- `web/src/control/default-layout.ts` (`DEFAULT_LAYOUT`)
- `web/src/control/input-state.ts` (`InputState`: merges touch, keyboard and gamepad sources)
- `web/src/control/sender.ts` (`ControlSender`: sends XPP gamepad updates to the robot)
- `web/src/control/keyboard.ts` (default key map, key source)
- `web/src/control/gamepad-api.ts` (physical gamepad source, per-panel gamepad map)
- `web/src/control/PanelCanvas.tsx` (lays widgets out on the grid)
- `web/src/control/widgets/Joystick.tsx`, `Button.tsx`, `Slider.tsx`, `Dpad.tsx`, `Abxy.tsx`, `Label.tsx`, `SquareBox.tsx` (`<SquareBox>`: the largest centered square, used by `Joystick`, `Dpad` and `Abxy`)
- `web/src/control/device.ts` (fullscreen, orientation lock, wake lock)

Tests: `tests/web/control/*.test.ts(x)`.

## Imports

- `RobotSession` from Connection (`@xrpcode/core`): `readFile`, `listDir`, `run`, `stop`, `running`, `xppActive`, `onXpp`, `onXppActive`, `sendXpp`; `XppMessage`, `XPP_STANDARD_IDS` from `xpp.ts` (see `specs/connection.md` → "XPP data channel").
- `openUpdatePrompt(robotId, reason)` and `isVersionNewer` from Robot setup (`web/src/robot-setup/`), to ask for an XRPLib update when the robot's library has no XPP (Site mounts `<UpdatePrompt>`).
- `CurrentRobot` from Site (`robot` prop), `useTheme()` from Site.
- "Edit layout" opens a file through the Coding Panel route: navigates to `/(slug)/code?open=<panel path>` (e.g. `/panels/arm.json`; Coding Panel opens the `open` query parameter as a tab). On the robot page without a Code tab (phones), **Edit layout** is not shown.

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
- **Named inputs** (issue #97): `type InputRef = InputName | NamedInput`, `type NamedInput = \`$${string}\``. `isNamedInput(ref): ref is NamedInput` (starts with `$`). `namedVar(ref)`: the XPP variable name, i.e. `ref` without the leading `$` (`"$lights"` → `"lights"`). Valid names match `^\$[A-Za-z_][A-Za-z0-9_]{0,30}$` (`isValidNamedInput`).
  - `toXppValue(varType: 1 | 2 | 3, value: number): number | boolean`: `BOOL` → `Math.abs(value) >= 0.5`; `INT` → `Math.round(value)`; `FLOAT` → `value`.
  - `buildNamedUpdate(current: Map<string, number>, last: Map<string, number>, defs: Map<string, {id: number; varType: 1 | 2 | 3}>, tolerance = 0.001): XppValue[]`: for every name in `current` that has a def (by variable name, without `$`) and whose value differs from `last` (missing in `last` counts as changed) by more than `tolerance`, `{id: def.id, type: def.varType, value: toXppValue(def.varType, v)}`. Names without a def are skipped.

### web/src/control/layout.ts

The file format of every panel file (`/panels/<name>.json` and the legacy `/control_panel.json`). Example with the issue #97 additions (named inputs, slider `range`, button `icon`, `gamepad` map):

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
    {"type": "label", "x": 0, "y": 0, "w": 4, "h": 1, "text": "Hold A to start"},
    {"type": "button", "x": 9, "y": 4, "w": 2, "h": 2, "input": "$lights", "label": "Lights", "mode": "toggle", "icon": "lightbulb", "color": "#f59e0b"},
    {"type": "slider", "x": 7, "y": 0, "w": 2, "h": 6, "input": "$arm", "range": [0, 180], "orientation": "vertical"}
  ],
  "keys": {"Space": "BUTTON_A", "KeyQ": "$lights", "KeyE": {"input": "$arm", "value": 90}},
  "gamepad": {"buttons[4]": "$lights", "axes[2]": "$arm"}
}
```

- Types: `interface PanelLayout { version: 1; title?: string; grid: [cols, rows]; widgets: Widget[]; keys?: Record<string, InputRef | {input: InputRef; value: number}>; gamepad?: Record<string, InputRef> }` and the `Widget` union below. Coordinates are grid cells (integers, `0 <= x`, `x + w <= cols`, same for `y`); `cols` 4–24, `rows` 3–16; default `grid` `[12, 6]`.
- Widgets:
  - Wherever an input is named (`input`, `axes`, `inputs`, `keys`, `gamepad`), a **named input** `"$name"` is also accepted (rules below). Standard inputs keep their old restrictions.
  - `joystick`: `axes: [InputRef, InputRef]` (x then y; each must be an axis `X1|Y1|X2|Y2` or a named input), optional `label`. Springs back to center on release. A named axis receives values in `[-1, 1]` with the same screen convention as standard axes (up = −1).
  - `button`: `input` (any input or named input), `label`, `mode: "hold" | "toggle"` (default `hold`), optional `color` (CSS color), optional `icon` (one of `BUTTON_ICONS`: `"lightbulb" | "zap" | "power" | "play" | "square" | "circle" | "arrow-up" | "arrow-down" | "arrow-left" | "arrow-right" | "rotate-cw" | "rotate-ccw" | "hand" | "volume-2" | "star"`, drawn with the matching lucide icon above or instead of the label; an unknown icon → warning, ignored). Pressed = `1`, released = `0`.
  - `slider`: `input` must be an axis (`X1|Y1|X2|Y2`; other standard inputs are on/off over XPP) or a named input; `range?: [min, max]` (numbers, `min < max`) is allowed **only** for named inputs (default `[-1, 1]`; a `range` on a standard axis → `error`); `orientation: "horizontal" | "vertical"` (default by aspect ratio), `spring: boolean` (default `false`; `true` returns to the **rest value** on release: `0` if `0` is inside the range, else `min`). The initial value is the rest value. Vertical sliders on a named input have `max` at the top; on a standard axis the top stays `−1` (screen convention).
  - `dpad`: `inputs?: [up, down, left, right]` (default the four `DPAD_*`; each a standard input or a named input).
  - `readout` is reserved for the Dashboard (issue #21): files containing it get a warning and the widget is skipped.
  - `label`: `text` (≤ 80 characters).
  - `abxy`: no extra fields (see `default-layout.ts`).
- `keys`: extra key bindings (`KeyboardEvent.code` → input or named input, with `value` for axes and named inputs, default `1`). They override the defaults for those keys.
- `gamepad` (issue #97): maps physical gamepad controls (standard mapping) to inputs, overriding the standard mapping for those controls only. Keys are `"buttons[<n>]"` (`n` 0–16) or `"axes[<n>]"` (`n` 0–3); values are an input name or a named input. An `axes[n]` entry may target a standard axis or a named input (value `[-1, 1]`, dead zone as usual); a `buttons[n]` entry may target any input (value = the button's `value`, 0–1, so analog triggers stay analog for named inputs). A bad key or target → `error`.
- **Named inputs**: `"$name"` with `isValidNamedInput` (else `error` with the widget index and field). The robot program must declare a writable XPP variable called `name` (see "Robot program side" below); the panel learns its id and type from the robot's VAR_DEF. Named inputs never count toward the 18 standard inputs.
- `sliderRest(widget): number` (the rest value rule above).
- `layoutNamedInputs(layout): Set<NamedInput>` lists the named inputs a layout uses (widgets, `keys`, `gamepad`).
- `layoutInputs(layout): Set<InputName>` lists the standard inputs a layout can reach (named inputs excluded).
- `parseLayout(text: string): {layout: PanelLayout; warnings: string[]} | {error: string}`:
  - Invalid JSON, wrong `version`, unknown widget `type`, unknown input names or out-of-grid widgets → `error` (with the widget index and field), shown in the panel with an **Edit layout** button.
  - Overlapping widgets and unknown extra fields → `warnings` (shown in a dismissible banner).
  - File size limit 8 KB (larger → `error`).

### web/src/control/default-layout.ts

- `DEFAULT_LAYOUT: PanelLayout` (`title: "Default gamepad"`), the built-in **Default gamepad** entry of the layout dropdown, expressed in the same JSON format as user panels so **Custom panel** can copy it. Grid `[12, 6]`, widgets as `(x, y, w, h)`:
  - `button BUMPER_L (0,0,2,1)`, `button TRIGGER_L (2,0,2,1)`, `button TRIGGER_R (8,0,2,1)`, `button BUMPER_R (10,0,2,1)` (labels LB, LT, RT, RB).
  - `joystick [X1, Y1] (0,1,3,5)`, `joystick [X2, Y2] (9,1,3,5)` (3×3 squares).
  - `button BACK (4,1,2,1)`, `button START (6,1,2,1)`.
  - `dpad (3,2,3,3)`, `abxy (6,2,3,3)` (3×3 squares, the same size as each joystick).
  - Decision (2026-12-16, #134): joysticks were 4×4 and D-pad/XYAB 2×2, too cramped to tap on phones; one layout for all devices (no phone-only variant) so **Custom panel** copies what users see.
- `abxy` is a widget type of its own (accepted in user files too): four round buttons in a diamond, Y top, X left, B right, A bottom, inputs fixed to `BUTTON_A/B/X/Y`.
- The old preference `localStorage["xrpcode.control.default"]` is replaced by the per-robot selection (`registry.ts`); it is read once only as a migration hint (see there) and then removed.
- A file containing `{"version": 1, "widgets": []}` shows an empty panel.

### web/src/control/registry.ts

The robot's panel list (issue #97). No registry file: the folder is the registry.

- `type PanelEntry = {path: string; title: string; layout: PanelLayout | null; error?: string; warnings: string[]}`: `title` is the layout's `title`, else the file name without `.json` (legacy file: `"control_panel"`); an unparsable file is still listed (`layout: null`, `error` from `parseLayout`) so the user can pick it and see the error with **Edit layout**.
- `type Selection = "default" | string` (a panel path).
- `PANELS_DIR = "/panels"`, `LEGACY_PANEL = "/control_panel.json"`.
- `loadPanels(session: RobotSession, robotId?: string): Promise<PanelEntry[]>` (with `robotId`, also writes the cache): `session.listDir("/panels")` (missing folder → none), keeps files ending in `.json` (not folders), reads each with `readFile` and parses it; then tries `readFile("/control_panel.json")` (missing → skipped) and appends it. Sorted by title (case-insensitive, then path). Never writes to the robot.
  - Reads only what is listed: one `listDir` + one read per file once per page open (minimal robot rule).
- Cache: `localStorage["xrpcode.control.panels." + robotId]` = JSON `[{path, text}]` (raw file texts, re-parsed on load) written after every successful `loadPanels`; `cachedPanels(robotId): PanelEntry[] | null`. Replaces the old single-layout cache `xrpcode.control.layout.<robotId>` (read once as a one-entry cache for `/control_panel.json` if the new key is missing, then removed).
- Selection: `getSelection(robotId): Selection | null` / `setSelection(robotId, sel)` in `localStorage["xrpcode.control.selected." + robotId]`.
- `resolveSelection(stored: Selection | null, entries: PanelEntry[]): Selection`: a stored panel path that is no longer listed, `"none"` (legacy preference removed in #136), or no stored value → fallback. Fallback: the legacy `/control_panel.json` if listed (old robots keep showing their panel), else `"default"`. `"default"` is always valid.
- `panelPathFor(name: string): string`: `"/panels/" + slug + ".json"` where `slug` is `name` lowercased, spaces → `-`, other characters outside `[a-z0-9_-]` removed, at most 40 characters; empty → `"panel"`.
- `createPanel(session, name, layout): Promise<string>`: `session.mkdir("/panels")` (ignore "exists"), writes `layout` with the given `title: name` as 2-space JSON to `panelPathFor(name)`; if that path already exists, asks the caller (throws `PanelExistsError(path)`; the UI asks "Replace?" and calls again with `{overwrite: true}`). Returns the path.

### web/src/control/LayoutPicker.tsx

- `<LayoutPicker entries selection onSelect(sel) onEdit() onNewFromDefault() canEdit hideEdit>` (`hideEdit` hides the two editing items and the bottom separator; set when `canEditFiles` is false): replaces the old ⋮ menu (issue #97).
  - A dropdown button (`aria-label="Layout"`) showing the selected entry's title (`Default gamepad`, or the panel title) with a chevron. Its menu lists **Default gamepad**, then (no separator, #150) every panel entry (title; an entry with an `error` shows a warning icon), the selected one checked. Picking one calls `onSelect`. (No **None** option and no **Reload panels** action, #136.)
  - When `!hideEdit`, below a separator in the same menu: **Add custom panel** (a `Plus` icon before the label; `canEdit`, issue #112, renamed in #150), then **Edit layout** last (enabled only when a robot panel is selected and `canEdit`).
  - `canEdit` is `false` without a session, while a program runs (commands are refused), and on the robot page when it has no Code tab (phones); disabled items show why in their `title`.
  - Keyboard accessible (`role="menu"`, arrow keys, `Escape` closes).

### web/src/control/input-state.ts

- `class InputState`: holds one 18-value array per source (`"touch"`, `"keys"`, `"gamepad"`), plus one `Map<string, number>` of named-input values per source (issue #97; keys are the variable names without `$`).
  - `set(source, index, value)`, `reset(source)` (clears both the array and the named map of that source), `resetAll()`.
  - `setNamed(source, name, value)`; `clearNamed(source, name)` (releases that source's hold so the value falls back to rest; keyboard and gamepad use it on release); helpers `setTouch(index|name, value)` and `inputValue(ref)`; `defineNamed(name, rest)`: records a named input's rest value (default `0`; a slider whose range excludes 0 uses `min`). A named input whose only sources are reset falls back to its rest value.
  - `values(): number[]`: per index, the value with the largest magnitude among the sources (ties: touch, then gamepad, then keys). This lets a phone user and a laptop keyboard both work without fighting over neutral values.
  - `namedValues(): Map<string, number>`: per known name (any source set it or `defineNamed` was called), the value furthest from its rest value among the sources (same tie order); a name no source has set is its rest value.
  - `onChange(cb)` (fires for both kinds).
  - `resetAll()` and the safety reset set named inputs back to their rest values (the sender then sends them, see below).
- `toggle` buttons keep their value in the touch source until tapped again.

### web/src/control/keyboard.ts

- `DEFAULT_KEYS` (official IDE mapping): `KeyA/KeyD` → `X1` −1/+1, `KeyW/KeyS` → `Y1` −1/+1, `KeyJ/KeyL` → `X2` −1/+1, `KeyI/KeyK` → `Y2` −1/+1, `Digit1`–`Digit8` → `BUTTON_A, BUTTON_B, BUTTON_X, BUTTON_Y, BUMPER_L, BUMPER_R, TRIGGER_L, TRIGGER_R`, `Digit9` → `BACK`, `Digit0` → `START`, arrow keys → `DPAD_*`.
- `buildKeyMap(layoutKeys?): KeyMap` (defaults plus layout overrides; a binding to a named input calls `state.setNamed("keys", name, value)` on keydown and resets it to the rest value on keyup) and `describeKeys(keys): string[]` (legend lines). `attachKeyboard(state: InputState, keys: KeyMap): () => void`: `keydown`/`keyup` on `window`; ignores events whose target is an input/textarea/contenteditable; ignores auto-repeat; `preventDefault` for mapped keys (no page scroll). Releasing one of two opposite keys while the other is held restores the held one's value.
- The panel shows a "Keyboard" legend (toggle) listing the active bindings.

### web/src/control/gamepad-api.ts

- `attachGamepads(state: InputState, onName?: (name: string | null) => void): () => void` (`onName` reports the connected gamepad's name, `null` when none): listens to `gamepadconnected` / `gamepaddisconnected`; while a gamepad is connected and the page is visible, polls `navigator.getGamepads()` with `requestAnimationFrame` and maps the **standard mapping** exactly as the official IDE: `axes[0..3]` → `X1, Y1, X2, Y2`; `buttons[0..9]` → `A, B, X, Y, BUMPER_L, BUMPER_R, TRIGGER_L, TRIGGER_R, BACK, START`; `buttons[12..15]` → `DPAD_UP, DPAD_DN, DPAD_L, DPAD_R`. Axis values with magnitude < 0.08 are treated as 0 (dead zone).
  - `setGamepadMap(map?: PanelLayout["gamepad"])` (returned with the detach function: `attachGamepads(...)` returns `{detach(): void; setMap(map): void}`; issue #97): controls listed in the map are routed to their target instead of the standard mapping (a remapped standard control no longer drives its standard input). A target that is a named input is written with `state.setNamed("gamepad", name, value)`. Setting a new map resets the gamepad source first.
- Shows the connected gamepad's name in the panel header.

### web/src/control/sender.ts

- `class ControlSender`
  - `constructor(session: RobotSession, state: InputState)`.
  - **Named-input definitions** (issue #97): the sender listens to `session.onXpp` at all times and records every `var_def` whose `permissions` is `2` or `3` (writable by the client) and whose `id >= 38` in `defs: Map<name, {id, varType}>`. Defs are cleared on `onXppActive(false)` (the next program announces its own). `definedNames(): Set<string>` and `onDefs(cb): () => void` expose them to the panel.
  - `setWantedNames(names: Set<string>)`: the named inputs the current layout uses. When listening starts (or the wanted set changes while listening) and some wanted name has no def, the sender sends one `{type: "program_start"}` message (the official `puppet.py` answers PROGRAM_START from the client by re-sending VAR_DEF for all custom variables; needed when the original VAR_DEF was missed, e.g. after a USB ↔ Wi-Fi switch or opening the panel mid-run). At most once per listening period.
  - **Listening** (XRPWeb behavior): on `session.onXppActive(true)` (PROGRAM_START), sends `{type: "subscribe", id: GAMEPAD_ENABLED_ID, rateHz: 1}`. The robot reports `$gamepad.enabled` in `var_update` messages (`session.onXpp`); the sender is **listening** while the latest value is `true`. `onXppActive(false)` or `enabled = false` stops listening (and, on PROGRAM_END, sends `unsubscribe` for id 19 if the session is still active).
  - While listening, every 50 ms: `buildUpdate(state.values(), lastSent)` plus `buildNamedUpdate(state.namedValues(), lastNamed, defs)`, merged into one `var_update` (named values appended; `encodeXpp` splits frames when needed); if not empty, `await session.sendXpp(msg)` and update `lastSent` / `lastNamed` (only after the send resolves; a send in progress skips the tick). A new def arriving while listening makes that name count as changed, so its current value is sent on the next tick.
  - When listening starts: `lastSent` is filled with a value that forces a full update (every index is sent once, so the robot starts from the panel's real state); `lastNamed` is cleared (every defined named input is sent once).
  - **Safety**: on `visibilitychange` to hidden, window `blur`, `pagehide`, or `dispose()`: `state.resetAll()` and send one all-neutral update immediately (if listening), including every defined named input at its rest value, so a robot never keeps driving after the user leaves the panel.
  - **Old library**: if a program runs (`session.running`) for 3 s without PROGRAM_START while the robot's `info().xrplib` is missing or below `2.2.1` (`isVersionNewer("2.2.1", xrplib)`), calls `onOldLibrary` listeners once per run (`onOldLibrary(cb): () => void`). The sender has no UI.
  - `dispose()`.
- The panel shows the listening state chip `"Robot is listening"` (green) only while active; when not listening, no not-listening chip is rendered (issue #111).

### web/src/control/ControlBridge.tsx

Official parity: in XRPWeb, a running gamepad program can be driven with the keyboard or a physical gamepad from anywhere in the IDE (e.g. right after pressing Run in the editor). Here the same works on every robot subpage.

- `<ControlBridge robot: CurrentRobot>{children}</ControlBridge>`: mounted by Site around the robot subpages (`routes/robot.tsx`) and by the robot-page bundle. For the current session it owns one `InputState`, attaches the keyboard (default keys; the layout's `keys` once the Control Panel has loaded a layout) and physical gamepads (standard mapping; the layout's `gamepad` map once loaded), and one `ControlSender`. Disposes them when the session changes. On the sender's `onOldLibrary`, calls Robot setup's `openUpdatePrompt(robotId, "xpp")` (the prompt then says "This robot's XRPLib is too old for the Control Panel" above its **Update now** / **Later** buttons); at most once per robot per browser session.
- `useControl(): {state: InputState; listening: boolean; gamepadName: string | null; setLayoutKeys(keys); setLayoutGamepad(map); setWantedNames(names: Set<string>); definedNames: Set<string>}` (the last three added by issue #97; they forward to `gamepad-api.ts` and the sender, and `definedNames` re-renders on `onDefs`): used by `<ControlPanel>` (adds the touch source to the same `InputState`) and by Site's top bar (a gamepad icon while listening, as XRPWeb shows).
- Keys typed into an editor, input or contenteditable are never used for driving (`keyboard.ts` rule), so the Code subpage stays usable while a program listens.
- **Read only (#131)**: while Connection's `useLease(robotId).readOnly`, `ControlBridge` detaches the keyboard and gamepads from the sender (no driving input is sent); it re-attaches when the session becomes controller again.

### web/src/control/ControlPanel.tsx

- `<ControlPanel robot: CurrentRobot canEditFiles?: boolean>` (`canEditFiles` default `true`; the robot-page bundle passes `false` when it has no Code tab, i.e. on phones: then **Edit layout** and **Custom panel** are hidden).
- On mount: if `robot.session` exists and not running, `loadPanels(session)` (registry); if a program is running (commands are refused while running), `cachedPanels(robotId)` (else an empty list). The shown layout is `resolveSelection(getSelection(robotId), entries)`: `"default"` → `DEFAULT_LAYOUT`; a path → that entry's layout, or its error with an **Edit layout** button.
- Picking an entry in `<LayoutPicker>` shows it immediately (no robot read: the entries are already loaded) and stores it with `setSelection`.
- Renders: header (`<LayoutPicker>` in place of the title, `"Robot is listening"` chip only when `listening` is true, gamepad name, **Full screen** button, keyboard legend toggle on non-phone screens only — hidden on `PHONE_QUERY` phones, #136), `<PanelCanvas>`.
  - **Add custom panel** (issue #112, replaces "New panel from default"): asks for a name (prompt dialog, default `"My panel"`), `createPanel(session, name, DEFAULT_LAYOUT)` (on `PanelExistsError` asks "Replace /panels/<x>.json?"), selects the new path, then opens it like Edit layout.
  - **Edit layout**: navigates to `/(slug)/code?open=<selected path>`.
- **Named inputs status** (issue #97): when the shown layout uses named inputs and the robot is listening, inputs not in `useControl().definedNames` are listed in a small dismissible note: "The running program does not declare: $lights, $arm" (their widgets still move but nothing is sent). Hidden in full screen.
- Uses `useControl()` (no own sender): widgets write to its `InputState` `touch` source (named inputs through `setNamed`; `defineNamed` is called for every named input of the shown layout with its rest value); the shown layout's `keys` and `gamepad` map are passed with `setLayoutKeys` / `setLayoutGamepad`, and `layoutNamedInputs` with `setWantedNames`; all three are cleared on unmount and when the selection changes.
- Without a session: widgets are shown disabled with "Connect to control the robot".
- **Read only (#131)**: when Connection's `useLease(robotId).readOnly`, the canvas is greyed and disabled (`PanelCanvas disabled`: `opacity-50`, `pointer-events-none`, widgets disabled; its own **Full screen** button stays usable), nothing is written to the `InputState` (so nothing is sent), and **Add custom panel** / **Edit layout** are disabled (title "Read only: controlled by another device"). Picking among already-loaded entries still works (no robot reads). Site's `<ReadOnlyBanner>` above the page explains it and offers **Take over**.
- **Full screen** (decisions 2026-12-09, issues #78 and #76): a **Full screen** button (`aria-label="Full screen"`, `Maximize` icon, label text hidden on narrow screens) in the header on all devices (laptop, tablet, phone). It is also offered by `<PanelCanvas>` when the canvas is too small (see below).
  - Entering (from a user tap): sets the `fullScreen` state, then calls `enterControlMode(root)` (browser Fullscreen API on the panel root, landscape lock where allowed, wake lock).
  - While `fullScreen`: the panel root is a CSS overlay (`fixed inset-0 z-50`, `bg-bg`) so it covers the site's top bar, tab bar and banners even where the Fullscreen API is missing (iOS Safari); the header (with the layout dropdown), keyboard legend, notices, warning banner and the "Connect to control the robot" line are not rendered; only the canvas (or the empty / error view) fills the viewport. One small floating **Exit full screen** button (`aria-label="Exit full screen"`, `Minimize` icon, `absolute top-2 left-1/2 -translate-x-1/2`, top center so it does not cover the default layout's widgets, which sit in the side and lower parts).
  - Leaving: the Exit button, `Escape` (keydown on `window`), or the browser leaving fullscreen (`fullscreenchange` with `document.fullscreenElement === null` after the panel had been the fullscreen element) clear `fullScreen` and call `exitControlMode()`. Unmounting the panel while full screen also calls `exitControlMode()`.
  - The running program, the `InputState` and the sender are not touched by entering or leaving.
- **Immersive** (`useImmersive().immersive`, a landscape phone, see `specs/site.md`): the header is compact (`py-1`, no title) and has a **Show navigation** button (`aria-label="Show navigation"`, `PanelTop` icon) calling `showNavigation()`; Stop stays in the Site top bar.

### web/src/control/PanelCanvas.tsx and widgets

- `<PanelCanvas layout state values>`: a CSS grid with `grid` columns × rows, scaled to fit the available area while keeping square cells; centered with empty margins. The canvas takes the remaining height of the Control page (`flex-1 min-h-0`; the page itself is `h-full` inside Site's full-height shell), so the whole panel is visible without scrolling.
  - **Laptops** (decision 2026-12-03, issue #57): when `isMobileDevice()` is false, the cell size is capped at `MAX_DESKTOP_CELL_PX = 72` (the default 12 × 6 gamepad is then at most 864 × 432 px) and the grid sits on a controller-like card (`card`, rounded, padded, soft shadow), centered. Phones are not capped (the panel fills the screen).
  - `Joystick`, `Dpad` and `Abxy` draw in the largest centered **square** of their cell area (CSS container units: the widget's box has `container-type: size`, the inner square is `min(100cqw, 100cqh)` on each side), so the joystick base and the buttons stay round instead of stretching with a non-square widget.
- All widgets use Pointer Events with `setPointerCapture`, so several fingers can use different widgets at once (multi-touch). `touch-action: none` on the canvas. Each widget writes to the `touch` source of `InputState`.
- `Joystick`: knob follows the pointer within a circle; value = offset / radius per axis, clamped to the unit circle; release → 0, 0.
- `Button`: pressed style while held; `toggle` mode flips on pointer down; `icon` drawn with lucide-react (`BUTTON_ICONS` → component map), label below it (icon only when no label).
- `Slider`: thumb along the track mapping linearly to `range` (default `[-1, 1]`); `spring` returns to the rest value on release; shows the current value as a small number for named inputs with a custom `range`.
- `Dpad`: four zones; a pointer in a diagonal corner presses the two adjacent directions.
- `Label`: static text.
- Widgets are large enough for thumbs: minimum `MIN_CELL_PX = 44` CSS px per cell. Below that (issue #76), the canvas shows, instead of the grid, a **Full screen** button (`btn btn-primary`, `Maximize` icon) that calls the `onFullScreen` prop (the panel's full-screen entry, which also asks for landscape). When `onFullScreen` is not given (already full screen), it shows the text "Enlarge the window or rotate your phone".
- Props: `<PanelCanvas layout state values disabled? onFullScreen?: () => void>`.


### Robot program side (named inputs, docs page `docs/control-panels.md`)

No new robot library: programs use the official `XRPLib.puppet` API directly (it ships with XRPLib ≥ 2.2.1, like the gamepad). The panel only sends while the program listens to the gamepad (`$gamepad.enabled`), so a program with named inputs also creates the gamepad:

```python
from XRPLib.gamepad import Gamepad
from XRPLib.puppet import Puppet, VAR_TYPE_BOOL, VAR_TYPE_FLOAT, PERM_WRITE_ONLY

gp = Gamepad.get_default_gamepad()          # starts XPP; the panel starts listening
pp = Puppet.get_default_puppet()
pp.define_variable("lights", VAR_TYPE_BOOL, PERM_WRITE_ONLY)   # panel input "$lights"
pp.define_variable("arm", VAR_TYPE_FLOAT, PERM_WRITE_ONLY)     # panel input "$arm"

while True:
    led_on = pp.get_variable("lights")
    angle = pp.get_variable("arm")
```

- `define_variable` sends VAR_DEF (id ≥ 38) to the client; the panel matches it by name. `VAR_TYPE_INT` also works (values rounded). `get_variable` returns the type's zero until the panel sends a value.
- The docs page `docs/control-panels.md` (written by hand, listed in `docs/index.md`; Doc module rules) explains: picking a layout, the `/panels/` folder, the file format with every widget and field (this spec's `layout.ts` section, in user words), named inputs with the Python snippet above, `keys` and `gamepad` maps, and **Custom panel**. Agents read it through the docs tools.

### web/src/control/device.ts

- `enterControlMode(el)`: on a user tap, `el.requestFullscreen()`, then `screen.orientation.lock("landscape")` (ignored where unsupported, e.g. iOS), and `navigator.wakeLock.request("screen")` (re-requested when the page becomes visible again). `exitControlMode()` releases them.
- `isMobileDevice()`: user-agent check (Android/iOS/Mobile). Used for the laptop cell cap; the old phone-only **Start controller** button is replaced by the **Full screen** button on all devices (issue #78).

## Tests

### tests/web/control/inputs.test.ts

- `buildUpdate` with one changed axis encodes (through `encodeXpp`) to the same bytes as XRPWeb `getChangedBytes` (`AA 55 02 07 01 01 02 <float32 LE> 55 AA` for `X1`); a changed button is an int32 0/1; nothing changed → `null`.
- Decoding with the official `puppet.py` rules and the `get_value` negation gives up = +1 for `Y1 = −1` (documents the convention).

### tests/web/control/layout.test.ts

- The example file parses without warnings. Each error case reports the widget index: unknown type, joystick with a button input, unknown input name, widget outside the grid, file > 8 KB, wrong version. Overlap → warning. `DEFAULT_LAYOUT` round-trips through `JSON.stringify` + `parseLayout`.
- `DEFAULT_LAYOUT` reaches all 18 inputs and has no overlaps; its joysticks are `w: 3` and its `dpad` / `abxy` are `w: 3, h: 3` (#134).
- Named inputs (issue #97): the example file (with `$lights`, `$arm`, `range`, `icon`, `gamepad`) parses without warnings and `layoutNamedInputs` returns `{$lights, $arm}`; `"$1bad"` → error with index; `range` on a standard axis → error; `range` with `min >= max` → error; `gamepad` key `"buttons[17]"` or `"axes[4]"` → error; unknown `icon` → warning.

### tests/web/control/input-state.test.ts

- Largest magnitude wins across sources; `reset(source)` only clears that source; toggle buttons stay on.
- Named: `setNamed` from two sources → furthest from rest wins; `defineNamed("arm", 0)` with range `[0, 180]` keeps rest 0; `resetAll()` returns named values to rest.

### tests/web/control/inputs.test.ts (additions)

- `toXppValue` for each type; `buildNamedUpdate` skips names without a def, sends changed ones with the def's id/type, treats missing `last` as changed.

### tests/web/control/registry.test.ts (mock session)

- `loadPanels`: two files in `/panels` plus a folder and a `.txt` file, plus the legacy file → three entries sorted by title, an invalid file listed with `error`; missing `/panels` → only legacy; nothing → `[]`; exactly one `listDir` and one `readFile` per file.
- Cache round-trip; migration from `xrpcode.control.layout.<id>`.
- `resolveSelection`: stored path missing → legacy if listed, else `"default"`; stored `"none"` → legacy if listed else `"default"` (#136).
- `panelPathFor("My Arm Panel!")` → `/panels/my-arm-panel.json`; `createPanel` makes the folder, writes `title`, throws `PanelExistsError` for an existing path unless `overwrite`.

### tests/web/control/gamepad-api.test.ts

- With a mocked `navigator.getGamepads`: the standard mapping drives `X1`/`BUTTON_A`; `setMap({"buttons[4]": "$lights", "axes[2]": "$arm"})` routes button 4 and axis 2 to named inputs and no longer to `BUMPER_L` / `X2`.

### tests/web/control/keyboard.test.ts

- `KeyW` down → `Y1 = −1`; `KeyW` + `KeyS` then `KeyS` up → `Y1 = −1`; events from an `<input>` are ignored; layout `keys` override defaults.

### tests/web/control/sender.test.ts (fake timers, mock session)

- PROGRAM_START → one `subscribe` for id 19; nothing else is sent until a `var_update` with id 19 = `true`; then a full update with all 18 ids; then only changes, at most one per 50 ms tick; a pending send skips ticks.
- `visibilitychange` to hidden sends an all-neutral update and resets state. `enabled = false` or `onXppActive(false)` stops sending.
- With `info().xrplib = "2.1.4"` and no PROGRAM_START within 3 s of a run, the update message appears.
- Named inputs: a `var_def` `{name: "lights", varType: 3, permissions: 2, id: 38}` then listening → the first update contains id 38 (bool); a read-only def (`permissions: 1`) is ignored; with `setWantedNames({"arm"})` and no def, one `program_start` is sent when listening starts (only once); a def arriving later is sent on the next tick; `onXppActive(false)` clears defs; visibility hidden sends named inputs at rest.

### tests/web/control/control-panel.test.tsx

- No panels → default gamepad; the legacy `/control_panel.json` only → it is selected; a stored selection `/panels/arm.json` → its widgets; an invalid selected file → error with Edit layout. While running, the cached panels are used and no `listDir`/`readFile` happens.
- The Layout dropdown lists Default gamepad and every panel (no **None** and no **Reload panels**, #136); picking one switches without robot reads and is remembered per robot (`xrpcode.control.selected.<id>`). On a phone (`PHONE_QUERY`), the upper-right **Keyboard** button is hidden (#136).
- **Custom panel** asks for a name, writes `/panels/<slug>.json` with the default widgets, selects it and navigates to `code?open=/panels/<slug>.json`; an existing file asks before replacing.
- With a named-input layout while listening and no def for `$arm`, the "does not declare: $arm" note is shown.
- A layout with a `readout` widget loads with a warning and without that widget.
- Full screen: clicking **Full screen** hides the header (no `Layout` dropdown), shows **Exit full screen**, and calls `requestFullscreen` on the panel root (mocked); clicking **Exit full screen** or pressing `Escape` restores the header; a `fullscreenchange` event with `document.fullscreenElement` back to `null` also restores it.
- With the canvas measured too small (mocked `getBoundingClientRect` + `ResizeObserver`), a **Full screen** button replaces the grid and enters full screen when clicked.
- #131: with `useLease` mocked as read-only, the widgets are greyed and disabled, a widget press writes nothing to the `InputState`, and Add custom panel / Edit layout are disabled; `ControlBridge` sends no keyboard input while read-only.

### Manual / hardware checks

- A program using the Python snippet in "Robot program side" receives `$lights` / `$arm` from a panel over USB, Bluetooth and Wi-Fi.
- With a robot running `XRPExamples` gamepad code: drive with touch on Android Chrome over Bluetooth, on the robot page over Wi-Fi, and with a keyboard and an Xbox controller over USB (app mode). Leaving the page stops the motors.
