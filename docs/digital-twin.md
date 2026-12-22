# Digital twin notes

The **Digital Twin** page shows your robot in 3D. Notes on its connectors record what is plugged in where, so you, your teammates and the [AI agent](ai-agent.md) all know the wiring.

## Add a note

Click a connector, write the note and save it. The note floats next to the robot, wired to its connector; drag it to move it. **Add motor** adds a motor and connects it to a port, and the **Chassis** menu picks the standard chassis, no chassis or your own model.

## Writing a good note

1. **First line**: the name of the component. Leave it out for a motor, because the motor itself is shown.
2. **Then**: what the student should do or know: which way the plug goes, what the part is for.
3. **Link**: the component's page, if there is one.

For example, on **Servo 1**:

```text
Claw servo
Plug the brown wire into the pin marked GND. 0 degrees is open, 90 is closed.
```

On a motor port, add the motor model and use the note to say what it does: "Lifts the arm. A positive effort moves it up."

You can leave the battery out.

## The file

Everything is stored on the robot in `/lib/xrpcode/twin.json`:

```json
{
  "version": 1,
  "chassis": "standard",
  "motors": [
    { "id": "m1", "type": "n20", "port": "motor_3", "label": "Lift", "position": [0.05, 0.08, 0.02], "rotation": [0, 0, 0] }
  ],
  "notes": {
    "motor_3": { "text": "Lifts the arm. A positive effort moves it up." },
    "servo_1": { "text": "Claw servo\n0 degrees is open, 90 is closed.", "link": "/docs/xrp-official-docs/xrplib" }
  },
  "model": null
}
```

- `notes`: one note per connector: `text`, and optionally `link` and `position` (where the card floats, in meters).
- `link` is an `https://` address or a page of these docs starting with `/docs/`.
- `motors`: `type` is `xrp-motor` or `n20`; `port` is a connector or `null`. Two motors cannot share a port.
- `chassis`: `standard`, `none` or `custom`. `model` describes your own model; the page writes it when you import one.

Connector names: `motor_l`, `motor_r`, `motor_3`, `motor_4`, `servo_1` to `servo_4`, `rangefinder`, `line`, `qwiic_0`, `qwiic_1`, `power`, `usb`.

Limits: 500 characters per note, 4 motors, and 8 KB for the whole file.
