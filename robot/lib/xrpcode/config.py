"""Reads /lib/xrpcode/config.json (written by robot-config.ts)."""

import binascii
import json

CONFIG_PATH = "/lib/xrpcode/config.json"


def default():
    return {"version": 1, "name": None, "wifi": None, "bluetooth_when_wifi": False}


def load():
    """Config dict; missing or invalid file gives the defaults. Writes nothing."""
    cfg = default()
    try:
        with open(CONFIG_PATH) as f:
            data = json.load(f)
        if isinstance(data, dict):
            cfg.update(data)  # unknown keys are kept
    except Exception:
        pass
    return cfg


def robot_id():
    import machine
    return binascii.hexlify(machine.unique_id()).decode()


def short_id():
    return robot_id()[11:16]


def name(cfg):
    return cfg.get("name") or ("xrp-" + short_id())
