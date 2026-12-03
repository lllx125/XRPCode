# xrpcode-boot v1  (marker line; the installer looks for "xrpcode-boot")
# Tiny, crash-proof hook: a broken or missing service must never stop the
# robot from booting, so every step is inside try.
try:
    import os
    # user_boot.py is the user's former /boot.py, kept by the installer.
    if "user_boot.py" in os.listdir("/lib/xrpcode"):
        exec(open("/lib/xrpcode/user_boot.py").read())
except Exception as e:
    pass
try:
    import xrpcode.start
    xrpcode.start.start()
except Exception as e:
    try:
        with open("/lib/xrpcode/boot_error.txt", "w") as f:
            f.write(repr(e))
    except Exception:
        pass
