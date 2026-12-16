# Modules

- XRP local (code get gets upload to the xrp board)
- Coding Panel (use a package to have a coding UI for python, File manager, blockly Python)
- Connection (USB, Bluetooth, LAN, Connection Panel)
- Digital Twin
- Doc
- Agent
- Control Panel

# Implementation

This is an upgraded XRPcode. We will use the original XRP code as external source and sill not modify it. We use re-build our coding website and resuing part of their code. Our website will be
`xrpcode.cornellcuprobotics.com` where the domain is hosted on a Vercel page.

## Connection

There are 3 ways of connection:
- wire
- blue tooth
- wifi (same network)

For wire and blue tooth, the connection will be same as before.
We will make it able to connect to WIFI and upload control and control it via wifi.
We can access the robot at `xrpcode.cornellcuprobotics.com/(robot name)-(robot id)`, you can access the robot at  `xrpcode.cornellcuprobotics.com/(robot name)` too. If multiple robot have the same name, then there will be a popup to pick the robots. 

When we visit `xrpcode.cornellcuprobotics.com`, there will be a selection panel for all available XRP, in 3 rows, wire, bluetooth, wifi. Each will be a widget with their name and model. 

On click the widget pairs you with the XRP and will send you to `xrpcode.cornellcuprobotics.com/(robot name)-(robot id)`. 

We can pair with multiple XRP by opening multiple windows, but the pairing method is unique: wire > wifi > bluetooth. When a better method is discovered, it will go to that section in the select panel, and connect with the new method and drop the previous method. It is also possible to switch method on the robot's control panel, we will provide and connection tab to choose pairing method, grey out the unavailable ones. However, disconnect and you will still see it in the automatic order.

Wifi however, requires a setup, we need to pair it with bluetooth or wire first and set up the wifi. If we detected no wifi is connected, we will just have a popup to setup wifi. We will also setup a local hosted page and code on the XRP so that phones can see it. (XRP local module)

All of these above requires running a local app. We will require the user to download this app, and the domain will just be showing information from the local host. We need the user to download and launch the app upfront, or skip (automatic when on unsupported device).

For users who does not want to download the app, haven't download or launch the app, or on phone. we will ask the user to look for usb or bluetooth (just like how it works now), pair, then everything else should work the same. So the home page becomes wire and bluetooth -> search for the device, wifi -> enter name to find the device. And the wifi page is hosted by the robot itself.

So the flow is:
1. open `xrpcode.cornellcuprobotics.com`
2. detect device, ask for download or lauch or skip XRPCode (directly skip if unable)
3. connection panel
4. pair and use normally

## Doc

The documentation will be at `xrpcode.cornellcuprobotics.com/docs`
The `docs/` folder will be the documentation and the deployed documentation page on the website, use `fumadocs` package.

Besides the rendered page, we also need the pure markdown page like `docs/xxx.md` so that the chatbot can grab it.

## Agent

This is a coding agent connection where you can use your favorite agent to
- code files on XRP
- run code in XRP (including tool call run the robot)
- reads XRP status
- read and explain documentation and other website related functions

The coding agent requires downloading the app, running the agent on local and signing up with users own account.

Both Codex and Claude Code support is required.


## Control Panel

This is a build in "Pestolink" where this is a control panel for the robot, default to a game pad like panel or nothing.

This can be customized by code by having a customized control panel file on the XRP, then the control panel will render this.

On phone it works like a game pad. On laptop, there are key mapping and if laptop paired with gamepad, can control by gamepad directly.

## Digital Twin

The digital twin page will be a rendered 3D model of the XRP centered. You can rotate and zoom with your mouse.

This is where you customize your robot, and do the following
- click a pin and add a note to it (what is it connected to, and docs)
- add a motor (we predefine the XRP motor and N20) and can connect the motor to the specific place on the board
- import a 3D model (one model only) of the robot

It can read status of the XRP, including but not limited to
- WIFI
- pairing status, method, port

This page will be the picture of the robot and will show up in the robot selection panel.