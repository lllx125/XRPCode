---
title: "Example Code"
---

> Cached copy of [Example Code](https://open-stem.github.io/XRP_MicroPython/examples.html) from the official XRPLib API; it may be out of date.

Feel free to read through, import, and use any of the below sample code:

*XRPExamples/drive_examples.py*

```python
from XRPLib.defaults import *
import time

"""
    By the end of this file students will learn how to control the drivetrain,
    both by setting effort values directly to the motors and by using go_straight and go_turn
"""

# drive straight for a set time period (defualt 1 second)
def drive_straight(drive_time: float = 1):
    drivetrain.set_effort(0.8, 0.8)
    time.sleep(drive_time)
    drivetrain.stop()

# drive at a slight counter clockwise arc for a set time period (default 1 second)
def arc_turn(turn_time: float = 1):
    drivetrain.set_effort(0.5, 0.8)
    time.sleep(turn_time)
    drivetrain.stop()

# turn CCW at a point for a set time period (default 1 second)
def point_turn(turn_time: float = 1):
    drivetrain.set_effort(-0.8, 0.8)
    time.sleep(turn_time)
    drivetrain.stop()

# pivot turn around the left wheel for a set time period (default 1 second)
def swing_turn(turn_time: float = 1):
    drivetrain.set_effort(0, 0.8)
    time.sleep(turn_time)
    drivetrain.stop()

# Driving in a circle by setting a difference in motor efforts
def circle():
    while True:
        drivetrain.set_effort(0.8, 1)

# Follow the perimeter of a square with variable sidelength
def square(sidelength):
    for sides in range(4):
        drivetrain.straight(sidelength, 0.8)
        drivetrain.turn(90)
    # Alternatively:
    # polygon(sidelength, 4)

# Follow the perimeter of an arbitrary polygon with variable side length and number of sides
# Side length in centimeters
def polygon(side_length, number_of_sides):
    for s in range(number_of_sides):
        drivetrain.straight(side_length)
        drivetrain.turn(360/number_of_sides)

# A slightly longer example program showing how a robot may follow a simple path
def test_drive():
    print("Driving forward 25cm")
    drivetrain.straight(25, 0.8)

    time.sleep(1)

    print("turn 90 degrees right")
    drivetrain.turn(90,0.8)

    time.sleep(1)

    print("turn 90 degrees left by setting speed negative")
    drivetrain.turn(90, -0.8)

    time.sleep(1)

    print("drive backwards 25 cm by setting distance negative")
    # There is no difference between setting speed or distance negative, both work
    drivetrain.straight(-25,0.8)
```

*XRPExamples/sensor_examples.py*

```python
from XRPLib.defaults import *
import time

"""
    By the end of this file students will learn how to read and use data from
    both the ultrasonic sensors and the line followers.
    They will also have a chance to learn the basics of proportional control.
"""

# Polling data from the ultrasonic sensor
def ultrasonic_test():
    while True:
        print(rangefinder.distance())
        time.sleep(0.1)

# Approaches a wall at a set speed and then stops
def drive_till_close(target_distance: float = 10.0):
    speed = 0.6
    while rangefinder.distance() > target_distance:
        drivetrain.set_effort(speed, speed)
        time.sleep(0.01)
    drivetrain.set_effort(0, 0)

# Maintains a certain distance from the wall using proportional control
def standoff(target_distance: float = 10.0):
    KP = 0.2
    while True:
        distance = rangefinder.distance()
        error = distance - target_distance
        drivetrain.set_effort(error * KP, error*KP)
        time.sleep(0.01)

# Maintains a certain distance from the wall while driving
#     using proportional control (sensor on right side of robot this time)
def wall_follow(target_distance: float = 10.0):
    KP = 0.1
    base_speed = 0.5
    while True:
        distance = rangefinder.distance()
        error = distance - target_distance
        print(error)
        drivetrain.set_effort(base_speed + error * KP, base_speed - error*KP)
        time.sleep(0.01)

# Follows a line using the line followers
def line_track():
    base_effort = 0.6
    KP = 0.6
    while True:
        # You always want to take the difference of the sensors because the raw value isn't always consistent.
        error = reflectance.get_left() - reflectance.get_right()
        print(error)
        drivetrain.set_effort(base_effort - error * KP, base_effort + error * KP)
        time.sleep(0.01)

# Polling data from the IMU
def imu_test():
    while True:
        print(f"Pitch: {imu.get_pitch()}, Heading: {imu.get_heading()}, Roll: {imu.get_yaw()}, Accelerometer output: {imu.get_acc_rates()}")
        time.sleep(0.1)

def climb_ramp(ramp_angle, angle_tolerance=3.5):
    speed = 0.6
    # Find ramp by driving forward
    while imu.get_pitch() < ramp_angle-angle_tolerance:
        drivetrain.set_effort(speed, speed)
        time.sleep(0.05)
    # Drive up ramp until angle levels out again
    while imu.get_pitch() >= ramp_angle-angle_tolerance:
        drivetrain.set_effort(speed, speed)
        time.sleep(0.05)
    # Then stop
    drivetrain.set_effort(0, 0)

ultrasonic_test()
```

*XRPExamples/led_example.py*

```python
from XRPLib.board import Board
from machine import Timer, Pin
import time

# Get a reference to the board
board = Board.get_default_board()

# Create a timer for the RGB LED, assuming it's present on this board
rgb_led_timer = Timer(-1)

# Conversion from hue to RGB
def hue_to_rgb(hue):
    # Initialize RGB values
    r = 0
    g = 0
    b = 0
    
    # Ensure hue is in range of [0,360)
    hue %= 360
    
    if(hue < 120):
        # Red to green region
        r = (120 - hue) / 120 * 255
        g = (hue -   0) / 120 * 255
        b = 0
    elif(hue < 240):
        # Green to blue region
        hue -= 120
        r = 0
        g = (120 - hue) / 120 * 255
        b = (hue -   0) / 120 * 255
    else:
        # Blue to red region
        hue -= 240
        r = (hue -   0) / 120 * 255
        g = 0
        b = (120 - hue) / 120 * 255
    
    # Return RGB as tuple of integers in range of [0,255]
    return (int(r), int(g), int(b))

def update_rgb_led_rainbow(timer):
    # Set hue based on current time. Hue is an angle up to 360 degrees,
    # so using the milliseconds divided by 10 creates a rainbow that
    # repeats every 3.6 seconds
    hue = time.ticks_ms() / 10
    
    # Compute RGB values
    rgb = hue_to_rgb(hue)
    
    # Max brightness is blinding, so recompute RGB values with 10% brightness
    brightness = 0.1
    r = int(rgb[0] * brightness)
    g = int(rgb[1] * brightness)
    b = int(rgb[2] * brightness)
    
    # Set the RGB LED color
    board.set_rgb_led(r, g, b)

def start_led_demo():
    # Make the monochrome LED start blinking
    board.led_blink(1)
    
    # If this board has an RGB LED, make it start changing colors
    if hasattr(Pin.board, "BOARD_NEOPIXEL"):
        # Set up timer to update the RGB LED at 100Hz for smooth color changes
        rgb_led_timer.init(freq = 100, callback = update_rgb_led_rainbow)

def stop_led_demo():
    # Make the monochrome LED stop blinking and turn off the LED
    board.led_blink(0)
    board.led_off()
    
    # If this board has an RGB LED, stop the timer and turn off the LED
    if hasattr(Pin.board, "BOARD_NEOPIXEL"):
        rgb_led_timer.deinit()
        board.set_rgb_led(0, 0, 0)

start_led_demo()
```

*XRPExamples/webserver_example.py*

```python
from XRPLib.defaults import *
import time
from machine import Timer

# Binding functions to the arrow buttons
webserver.registerForwardButton(lambda: drivetrain.set_effort(0.5, 0.5))
webserver.registerLeftButton(lambda: drivetrain.set_effort(-0.5, 0.5))
webserver.registerRightButton(lambda: drivetrain.set_effort(0.5, -0.5))
webserver.registerBackwardButton(lambda: drivetrain.set_effort(-0.5, -0.5))
webserver.registerStopButton(lambda: drivetrain.set_effort(0, 0))

# Binding functions to custom buttons
webserver.add_button("Close Server", lambda: webserver.stop_server())
webserver.add_button("Blink", lambda: board.led_blink(2))
webserver.add_button("LED Off", lambda: board.led_off())
webserver.add_button("Servo Up", lambda: servo_one.set_angle(90))
webserver.add_button("Servo Down", lambda: servo_one.set_angle(0))

# Logging static data to the webserver
# webserver.log_data("test", "test")
# webserver.log_data("List", [1,2,3])
# webserver.log_data("Dict", {"a":1,"b":2,"c":3})
# webserver.log_data("Tuple", (1,2,3))

def log_time_and_range():
    # This function is called every second to update the data on the webserver
    webserver.log_data("Time", time.time())
    webserver.log_data("Range", rangefinder.distance())
    webserver.log_data("Left Motor", left_motor.get_position())
    webserver.log_data("Right Motor", right_motor.get_position())
    webserver.log_data("Button State", board.is_button_pressed())

timer = Timer(-1)
timer.init(freq=4, mode=Timer.PERIODIC, callback=lambda t: log_time_and_range())

def connect_and_start_webserver():
    # Connect to the network and start the webserver in bridge mode
    # Network ssid and password are stored in root/secrets.json
    webserver.connect_to_network()
    webserver.start_server()

def start_network_and_webserver():
    # Start the webserver in access point mode
    # Network ssid and password are stored in root/secrets.json
    webserver.start_network()
    webserver.start_server()

start_network_and_webserver()
```
