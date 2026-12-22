# USB stops working after replugging

**Symptom:** after you unplug the USB cable and plug it back in, the robot does not show up, on the website or in the app. Windows may say **"USB device not recognized"**, or list an "Unknown USB Device (Device Descriptor Request Failed)". Commands that were running may hang, and the app may log errors such as `Writing to COM port ... error code 31`.

## Why it happens

When the battery pack is connected and the power switch is on, **unplugging USB does not turn the robot off**. The board keeps running from the battery, with its USB connection in a half-closed state. When you plug it back in, the computer may not be able to talk to it again, especially if the board was busy or had frozen.

The same applies when the robot seems frozen: unplugging USB alone does not restart it while the battery is on.

## What to do

1. Unplug USB **and** turn the power switch **off**. (With no switch, disconnect the battery pack.)
2. Wait about 5 seconds.
3. Turn the power switch back on, then plug USB back in.

To avoid the problem, turn the robot off before you unplug or replug it.

If Windows still does not recognize it after a full power cycle, hold the **BOOTSEL** button while plugging in USB. A drive named `RP2350` appears, and you can reinstall the firmware from the robot setup page.

## Related: the robot looks busy after it starts

If `/start.py` runs a program at power-on (for example a control panel program), the robot runs that program first. Until it ends, the robot does not answer other requests: the Connection page's **Wireless mode** card may show neither Bluetooth nor Wi-Fi selected, and file or run commands wait. Press **Stop**, or wait for the program to finish.

## Example (2026-12-17)

Robot "xrptest" (XRP Controller RP2350) was replugged while on battery. Windows reported "USB device not recognized", and the robot disappeared from the website and the app. After a full power cycle it came back on USB and joined Wi-Fi again by itself.
