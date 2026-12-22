// The twin file format lives in `@xrpcode/core`: the app's agent edits the same file (#188).
// See specs/digital-twin.md -> twin-file.ts.
export {
  DEFAULT_BOARD_PLACEMENT,
  MAX_MOTORS,
  MAX_NOTE_CHARS,
  MAX_TWIN_BYTES,
  MOTOR_PORT_IDS,
  TwinTooLargeError,
  emptyTwin,
  isValidLink,
  newMotor,
  parseTwin,
  serializeTwin,
  validateTwin,
  type Chassis,
  type MotorType,
  type TwinFile,
  type TwinModel,
  type TwinMotor,
  type TwinNote,
  type Vec3,
} from "@xrpcode/core";
