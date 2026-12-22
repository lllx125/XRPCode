# Control panels

The **Control** page drives the robot with on-screen widgets, the keyboard or a physical gamepad. What it shows is a **layout**: a small JSON file stored on the robot.

## Picking a layout

Open the **Layout** menu in the Control page header:

- **Default gamepad**: the built-in gamepad (sticks, A/B/X/Y, D-pad, bumpers).
- **Every panel on the robot**: one entry per file in `/panels/` (and the older `/control_panel.json`). A file with a mistake has a warning sign; pick it to see the error and press **Edit layout**.
- **Add custom panel** asks for a name, creates `/panels/<name>.json` from the default gamepad and opens it.
- **Edit layout** opens the selected file in the Code page.

The choice is remembered per robot. While a program is running the robot cannot be read, so the last loaded list is used.

## The `/panels/` folder

Every `/panels/<name>.json` file is one panel. There is no index file: add a file and it appears in the menu.

## File format

```json
{
  "version": 1,
  "title": "Arm and lights",
  "grid": [12, 6],
  "widgets": [
    { "type": "joystick", "x": 0, "y": 1, "w": 4, "h": 4, "axes": ["X1", "Y1"], "label": "Drive" },
    { "type": "button", "x": 9, "y": 2, "w": 2, "h": 2, "input": "$lights", "icon": "lightbulb", "mode": "toggle" },
    { "type": "slider", "x": 5, "y": 0, "w": 4, "h": 1, "input": "$arm", "range": [0, 180] }
  ],
  "keys": { "KeyL": "$lights" },
  "gamepad": { "buttons[4]": "$lights", "axes[2]": "$arm" }
}
```

Top-level fields: `version` (1), `title`, `grid` (columns and rows, default `[12, 6]`), `widgets`, `keys`, `gamepad`. Every widget has `type`, `x`, `y`, `w`, `h` (grid cells).

| Widget | Fields |
|---|---|
| `joystick` | `axes`: two inputs (x, y), `label` |
| `button` | `input`, `label`, `mode` (`hold` or `toggle`), `color`, `icon` |
| `slider` | `input`, `label`, `range` (named inputs only), `orientation` (`horizontal` or `vertical`), `spring` (return to rest on release) |
| `dpad` | `inputs`: four inputs (up, down, left, right), default the D-pad |
| `abxy` | none (the four face buttons) |
| `label` | `text` |

Icons for buttons: `lightbulb`, `zap`, `power`, `play`, `square`, `circle`, `arrow-up`, `arrow-down`, `arrow-left`, `arrow-right`, `rotate-cw`, `rotate-ccw`, `hand`, `volume-2`, `star`. An unknown icon is ignored with a warning.

Standard inputs: `X1`, `Y1`, `X2`, `Y2`, `BUTTON_A`, `BUTTON_B`, `BUTTON_X`, `BUTTON_Y`, `BUMPER_L`, `BUMPER_R`, `TRIGGER_L`, `TRIGGER_R`, `BACK`, `START`, `DPAD_UP`, `DPAD_DN`, `DPAD_L`, `DPAD_R`. Sticks push up as -1 and buttons are 0 or 1, as in `XRPLib.gamepad`.

## Named inputs

The 18 standard inputs are not always enough. Any widget, key or gamepad control can instead target a **named input** such as `"$lights"` (a `$`, a letter or `_`, then up to 30 letters, digits or `_`). The robot program declares it with `XRPLib.puppet` (XRPLib 2.2.1 or later):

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

- The panel only sends while the program uses the gamepad, so create it as above.
- `VAR_TYPE_INT` also works (values are rounded). `get_variable` returns the type's zero until the panel sends a value.
- A slider's `range` sets the values it sends (default `[-1, 1]`). It rests at 0 when 0 is inside the range, else at the minimum. Vertical named sliders have the maximum at the top.
- If the layout uses a name the running program has not declared, the panel lists it in a note at the top.

## Keys and gamepad maps

`keys` maps a keyboard code to an input: `"Space": "BUTTON_A"`, `"KeyL": "$lights"`, or `{ "input": "$arm", "value": 90 }` to send a fixed value while held. A layout's keys replace the default key for the same code.

`gamepad` remaps physical gamepad controls: the keys are `buttons[0]` to `buttons[16]` and `axes[0]` to `axes[3]`, the values are inputs (axes can only target an axis or a named input). A remapped control no longer drives its standard input.

## Example: two arrows for one motor

`/panels/motor-l.json` has two buttons, which also work with the arrow keys:

```json
{
  "version": 1,
  "title": "Motor L",
  "grid": [8, 4],
  "widgets": [
    { "type": "button", "x": 1, "y": 1, "w": 3, "h": 2, "input": "DPAD_UP", "label": "Forward", "icon": "arrow-up" },
    { "type": "button", "x": 4, "y": 1, "w": 3, "h": 2, "input": "DPAD_DN", "label": "Backward", "icon": "arrow-down" }
  ],
  "keys": { "ArrowUp": "DPAD_UP", "ArrowDown": "DPAD_DN" }
}
```

The panel only sends inputs; a program on the robot turns them into motion:

```python
from time import sleep_ms
from XRPLib.encoded_motor import EncodedMotor
from XRPLib.gamepad import Gamepad

motor = EncodedMotor.get_default_encoded_motor(1)   # the port marked Motor L
gp = Gamepad.get_default_gamepad()

try:
    while True:
        forward = gp.is_button_pressed(gp.DPAD_UP)
        backward = gp.is_button_pressed(gp.DPAD_DN)
        motor.set_effort(0.5 * (int(forward) - int(backward)))   # both or none: stop
        sleep_ms(20)
finally:
    motor.set_effort(0)   # also when you press Stop
```
