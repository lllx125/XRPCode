# Getting Started

XRPCode is a browser IDE for the [XRP robot](https://experientialrobotics.org/). Connect a robot over USB, Bluetooth or Wi-Fi from the [robot selection page](/), then write and run Python or Blockly programs, drive it with the gamepad, and explore its hardware in 3D.

These docs collect everything you need while working with the robot.

## Sections

| Section | What you will find |
|---|---|
| [XRP Official Docs](xrp-official-docs/index.md) | A copy of Open-STEM's XRP User's Guide (building, driving, motors, sensors, the gamepad) and the XRPLib API reference. Start here if you are new to the XRP. |
| [Coding the robot](code.md) | How files, Run, the start file, repo mode (many robots on the same code) and Wi-Fi setup work. |
| [Control panels](control-panels.md) | Design your own gamepad layouts for the Control page: widgets, named inputs (`$lights`), keys and gamepad maps. |
| [Digital twin notes](digital-twin.md) | Record what is plugged in where: how to write a note, and the `twin.json` file. |
| [Using the AI agent](ai-agent.md) | Set up Codex, Claude Code or Antigravity to code your robot with you: chats, approvals, privacy. |
| [XRPCode Official Issues](xrpcode-official-issues/index.md) | Known problems in the official XRP software (Bluetooth, Wi-Fi, firmware) and how XRPCode works around them. |
| [Potential issues](potential-issues/index.md) | Hardware and setup problems you may hit with a real robot (for example motors that do not turn) and how to diagnose them. |

## XRPCode source & issues

- [XRPCode GitHub repository](https://github.com/lllx125/XRPCode): public source code for the XRPCode website and xrpVibe desktop app.
- [Issue tracker](https://github.com/lllx125/XRPCode/issues): report bugs (`Bug` label) or check known issues.

## Official XRP resources

- [XRPCode (official editor)](https://xrpcode.wpi.edu): the official browser IDE for the XRP.
- [experiential.bot](https://experiential.bot): the XRP site (kits, news, community).
- [XRP User's Guide](https://xrpusersguide.readthedocs.io/en/latest/): the up-to-date version of the guide copied in this site.
- [XRPLib API docs](https://open-stem.github.io/XRP_MicroPython/): the up-to-date XRPLib reference.

## Where to start

1. New to the robot? Read the [introduction](xrp-official-docs/users-guide/introduction.md) and [building](xrp-official-docs/users-guide/building.md) pages.
2. Ready to code? See [driving](xrp-official-docs/users-guide/driving.md) and the [XRPLib API](xrp-official-docs/xrplib/index.md).
3. Connection trouble? Check the [Bluetooth](xrpcode-official-issues/bluetooth.md) and [Wi-Fi](xrpcode-official-issues/wifi-and-firmware.md) notes.

Every page is also available as plain markdown (add `.md` to its address), so coding agents can read it.
