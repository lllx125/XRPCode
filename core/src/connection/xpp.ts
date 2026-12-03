/**
 * XPP (XRP Puppet Protocol) frame codec (see `specs/connection.md` →
 * "XPP data channel" and "xpp.ts").
 *
 * Frame: `AA 55 <type> <len> <payload: len bytes> 55 AA`, `len ≤ 251`,
 * multi-byte values little-endian. Constants and the standard variable id
 * table are copied from the official `XRPLib/puppet.py` (XRP_MicroPython,
 * GPL-3.0); `tests/core/connection/xpp.test.ts` keeps them in sync.
 */

import { concatBytes, utf8Decode, utf8Encode } from "./platform";

/** Frame start and end markers. */
export const XPP_START = [0xaa, 0x55] as const;
export const XPP_END = [0x55, 0xaa] as const;
/** Largest payload of one frame (`MAX_PAYLOAD_SIZE`). */
export const XPP_MAX_PAYLOAD = 251;
/** Largest `count` of one VAR_UPDATE (the robot rejects more). */
export const XPP_MAX_UPDATE_COUNT = 50;

/** Message types (`MSG_TYPE_*`). */
export const XPP_TYPE = {
  VAR_DEF: 1,
  VAR_UPDATE: 2,
  SUBSCRIBE: 3,
  UNSUBSCRIBE: 4,
  PROGRAM_START: 5,
  PROGRAM_END: 6,
  HEARTBEAT: 7,
} as const;

/** Variable types (`VAR_TYPE_*`). */
export const XPP_VAR = { INT: 1, FLOAT: 2, BOOL: 3 } as const;

/** Variable permissions from the robot's point of view (`PERM_*`). */
export const XPP_PERM = { READ_ONLY: 1, WRITE_ONLY: 2, READ_WRITE: 3 } as const;

/** First id given to custom variables (announced with VAR_DEF). */
export const XPP_FIRST_CUSTOM_ID = 38;

/** `_STANDARD_VAR_IDS` of the official `puppet.py`: fixed ids 1–37. */
export const XPP_STANDARD_IDS: Record<string, number> = {
  "$gamepad.x1": 1,
  "$gamepad.y1": 2,
  "$gamepad.x2": 3,
  "$gamepad.y2": 4,
  "$gamepad.button_a": 5,
  "$gamepad.button_b": 6,
  "$gamepad.button_x": 7,
  "$gamepad.button_y": 8,
  "$gamepad.bumper_l": 9,
  "$gamepad.bumper_r": 10,
  "$gamepad.trigger_l": 11,
  "$gamepad.trigger_r": 12,
  "$gamepad.back": 13,
  "$gamepad.start": 14,
  "$gamepad.dpad_up": 15,
  "$gamepad.dpad_dn": 16,
  "$gamepad.dpad_l": 17,
  "$gamepad.dpad_r": 18,
  "$gamepad.enabled": 19,
  "$imu.yaw": 20,
  "$imu.roll": 21,
  "$imu.pitch": 22,
  "$imu.acc_x": 23,
  "$imu.acc_y": 24,
  "$imu.acc_z": 25,
  "$encoder.left": 26,
  "$encoder.right": 27,
  "$encoder.3": 28,
  "$encoder.4": 29,
  "$current.left": 30,
  "$current.right": 31,
  "$current.3": 32,
  "$current.4": 33,
  "$rangefinder.distance": 34,
  "$reflectance.left": 35,
  "$reflectance.right": 36,
  $voltage: 37,
};

export type XppVarType = 1 | 2 | 3;
export type XppPermissions = 1 | 2 | 3;

/** One variable value: int → int32, float → float32, bool → 1 byte. */
export type XppValue = { id: number; type: XppVarType; value: number | boolean };

/** A decoded XPP message. */
export type XppMessage =
  | { type: "var_def"; name: string; varType: XppVarType; permissions: XppPermissions; id: number }
  | { type: "var_update"; values: XppValue[] }
  | { type: "subscribe"; id: number; rateHz: number }
  | { type: "unsubscribe"; id: number }
  | { type: "program_start" }
  | { type: "program_end" }
  | { type: "heartbeat"; payload: Uint8Array };

/** Wraps a payload into one frame. */
export function packXppFrame(type: number, payload: Uint8Array): Uint8Array {
  if (payload.length > XPP_MAX_PAYLOAD) throw new Error(`XPP payload too large: ${payload.length}`);
  const out = new Uint8Array(payload.length + 6);
  out[0] = XPP_START[0];
  out[1] = XPP_START[1];
  out[2] = type;
  out[3] = payload.length;
  out.set(payload, 4);
  out[4 + payload.length] = XPP_END[0];
  out[5 + payload.length] = XPP_END[1];
  return out;
}

/** Number of value bytes for a variable type. */
function valueSize(type: XppVarType): number {
  return type === XPP_VAR.BOOL ? 1 : 4;
}

/** `var_id, var_type, value` bytes of one update entry. */
function encodeValue(v: XppValue): Uint8Array {
  const out = new Uint8Array(2 + valueSize(v.type));
  out[0] = v.id & 0xff;
  out[1] = v.type;
  const view = new DataView(out.buffer);
  if (v.type === XPP_VAR.INT) view.setInt32(2, Number(v.value) | 0, true);
  else if (v.type === XPP_VAR.FLOAT) view.setFloat32(2, Number(v.value), true);
  else out[2] = v.value ? 1 : 0;
  return out;
}

/**
 * Encodes one message. A `var_update` with more than 50 values or a payload
 * over 251 bytes is split into several frames, returned concatenated.
 */
export function encodeXpp(msg: XppMessage): Uint8Array {
  switch (msg.type) {
    case "var_def": {
      const name = utf8Encode(msg.name);
      const payload = new Uint8Array(name.length + 4);
      payload[0] = name.length;
      payload.set(name, 1);
      payload[1 + name.length] = msg.varType;
      payload[2 + name.length] = msg.permissions;
      payload[3 + name.length] = msg.id & 0xff;
      return packXppFrame(XPP_TYPE.VAR_DEF, payload);
    }
    case "var_update": {
      // Greedily fill frames: at most 50 values and 251 payload bytes each.
      const frames: Uint8Array[] = [];
      let entries: Uint8Array[] = [];
      let size = 1; // the count byte
      const flush = () => {
        if (entries.length === 0) return;
        frames.push(packXppFrame(XPP_TYPE.VAR_UPDATE, concatBytes(Uint8Array.of(entries.length), ...entries)));
        entries = [];
        size = 1;
      };
      for (const v of msg.values) {
        const entry = encodeValue(v);
        if (entries.length >= XPP_MAX_UPDATE_COUNT || size + entry.length > XPP_MAX_PAYLOAD) flush();
        entries.push(entry);
        size += entry.length;
      }
      flush();
      return concatBytes(...frames);
    }
    case "subscribe":
      return packXppFrame(XPP_TYPE.SUBSCRIBE, Uint8Array.of(msg.id & 0xff, msg.rateHz & 0xff));
    case "unsubscribe":
      return packXppFrame(XPP_TYPE.UNSUBSCRIBE, Uint8Array.of(msg.id & 0xff));
    case "program_start":
      return packXppFrame(XPP_TYPE.PROGRAM_START, new Uint8Array(0));
    case "program_end":
      return packXppFrame(XPP_TYPE.PROGRAM_END, new Uint8Array(0));
    case "heartbeat":
      return packXppFrame(XPP_TYPE.HEARTBEAT, msg.payload);
  }
}

function isVarType(t: number): t is XppVarType {
  return t === 1 || t === 2 || t === 3;
}

/** Decodes the payload of one frame; malformed payloads and unknown types give `null`. */
export function decodeXppPayload(type: number, payload: Uint8Array): XppMessage | null {
  switch (type) {
    case XPP_TYPE.VAR_DEF: {
      if (payload.length < 1) return null;
      const nameLen = payload[0];
      if (payload.length < 1 + nameLen + 3) return null;
      const varType = payload[1 + nameLen];
      const permissions = payload[2 + nameLen];
      if (!isVarType(varType) || !(permissions >= 1 && permissions <= 3)) return null;
      return {
        type: "var_def",
        name: utf8Decode(payload.subarray(1, 1 + nameLen)),
        varType,
        permissions: permissions as XppPermissions,
        id: payload[3 + nameLen],
      };
    }
    case XPP_TYPE.VAR_UPDATE: {
      if (payload.length < 1) return null;
      const count = payload[0];
      if (count === 0 || count > XPP_MAX_UPDATE_COUNT) return null;
      const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
      const values: XppValue[] = [];
      let offset = 1;
      for (let i = 0; i < count; i++) {
        if (offset + 2 > payload.length) return null;
        const id = payload[offset];
        const varType = payload[offset + 1];
        offset += 2;
        if (!isVarType(varType)) return null;
        const size = valueSize(varType);
        if (offset + size > payload.length) return null;
        let value: number | boolean;
        if (varType === XPP_VAR.INT) value = view.getInt32(offset, true);
        else if (varType === XPP_VAR.FLOAT) value = view.getFloat32(offset, true);
        else value = payload[offset] !== 0;
        offset += size;
        values.push({ id, type: varType, value });
      }
      return { type: "var_update", values };
    }
    case XPP_TYPE.SUBSCRIBE:
      return payload.length >= 2 ? { type: "subscribe", id: payload[0], rateHz: payload[1] } : null;
    case XPP_TYPE.UNSUBSCRIBE:
      return payload.length >= 1 ? { type: "unsubscribe", id: payload[0] } : null;
    case XPP_TYPE.PROGRAM_START:
      return { type: "program_start" };
    case XPP_TYPE.PROGRAM_END:
      return { type: "program_end" };
    case XPP_TYPE.HEARTBEAT:
      return { type: "heartbeat", payload: payload.slice() };
    default:
      return null;
  }
}
