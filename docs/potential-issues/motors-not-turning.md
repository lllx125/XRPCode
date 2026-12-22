# Motors do not turn

**Symptom:** a program sets a motor's effort, but the wheel does not move, and `get_position_counts()` stays at `0`.

The cause can be the program, power, a cable, the motor's encoder, or the board itself. The checks below separate them, from the cheapest to the most decisive. They are written for the **SparkFun XRP Controller with RP2350**.

## 1. Check the program

Make sure the program drives the port the motor is plugged into:

| Port | `EncodedMotor.get_default_encoded_motor(n)` | Pins (IN 1 / IN 2) |
|---|---|---|
| Motor L | `1` | GPIO34 / GPIO35 |
| Motor R | `2` | GPIO32 / GPIO33 |
| Motor 3 | `3` | GPIO20 / GPIO21 |
| Motor 4 | `4` | GPIO10 / GPIO11 |

A program that uses `motor.DualPWMMotor(34, 35)` drives Motor L only. A motor on Motor R will not move.

## 2. Check power

The motors run from the battery pack with the power switch on. Read the voltage the board sees:

```python
from XRPLib.board import Board
print(Board.get_default_board().get_battery_voltage())
```

About 5 V is USB alone; with batteries it is higher. `are_motors_powered()` only checks that this is above about 4.3 V, so it says `True` on USB too.

## 3. Measure the motor current

Each motor port has a current sensor (`MOTOR_L_CURRENT`, `MOTOR_R_CURRENT`, `MOTOR_3_CURRENT`, `MOTOR_4_CURRENT`). It shows whether power reaches the motor, without anyone watching the wheel. Run this script; it spins each port for one second (lift the robot first):

```python
from machine import Pin, ADC
from XRPLib.encoded_motor import EncodedMotor
import time

def average(adc):
    total = 0
    for _ in range(50):
        total += adc.read_u16()
        time.sleep_ms(2)
    return total // 50

for index, port in ((1, "L"), (2, "R"), (3, "3"), (4, "4")):
    motor = EncodedMotor.get_default_encoded_motor(index)
    sensor = ADC(Pin("MOTOR_%s_CURRENT" % port))
    start = motor.get_position_counts()
    motor.set_effort(1.0)
    time.sleep(0.5)
    current = average(sensor)
    time.sleep(0.5)
    motor.set_effort(0)
    time.sleep(0.3)
    print("Motor", port, "encoder change", motor.get_position_counts() - start, "current", current)
```

Read the result for each port that has a motor:

| Current | Encoder change | What it means |
|---|---|---|
| above 0 | moves | Healthy. |
| above 0 | `0`, but the wheel spins | The encoder or its cable is bad. Effort works; position and speed do not. |
| high | `0`, the wheel does not move | The motor is stalled or jammed. |
| `0` on one port | `0` | Loose cable or bad motor on that port. Swap it to another port to tell which. |
| **`0` on every port** | `0` | **The board's motor driver (or its power) is faulty.** |

## 4. Rule out software

To be sure the library is not the cause, drive a port's pins directly, without XRPLib:

```python
from machine import Pin, ADC
import time
sensor = ADC(Pin("MOTOR_R_CURRENT"))
Pin("MOTOR_R_IN_2", Pin.OUT).value(0)
Pin("MOTOR_R_IN_1", Pin.OUT).value(1)
time.sleep(0.5)
print("current", sensor.read_u16())
Pin("MOTOR_R_IN_1", Pin.OUT).value(0)
```

If the current is still `0`, the program and the library are not the problem.

## 5. Confirm with another board

Move the motors to a board that works. If they turn there, the first board is faulty: mark it and stop using it for anything that moves.

## Example (2026-12-17)

Robot "anothertest" (XRP Controller RP2350, MicroPython 1.28.0, XRPLib 2026.10.1): no motor turned on Motor L or Motor R.

- The program drove Motor L's pins correctly, and the same result came from driving the pins directly.
- Turning Wi-Fi off, and booting with Wi-Fi disabled, changed nothing.
- Power was fine: 5.1 V on USB, 5.57 V with the battery pack, switch on.
- Every port's current sensor read `0` at full effort.
- On another board the same Motor L turned (3559 encoder counts). Motor R drew current there but its encoder read `0`.

Verdict: the board's motor driver was faulty.
