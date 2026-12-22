// Edits of the twin file made by the agent's `twin_update` tool (#188), applied and checked
// as one step. See specs/digital-twin.md -> twin-changes.ts.
import { validateTwin, type Chassis, type MotorType, type TwinFile, type TwinMotor, type TwinNote, type Vec3 } from "./twin-file";

/** Where new motors appear: beside the robot, the first free slot. */
const MOTOR_SLOTS: Vec3[] = [
  [0.12, 0.03, 0.04],
  [-0.12, 0.03, 0.04],
  [0.12, 0.03, -0.06],
  [-0.12, 0.03, -0.06],
];

/** Connector ids of the XRP boards (web/public/models/xrp/board-map.json, checked by a test). */
const CONNECTOR_ID =
  /^(motor_[lr34]|servo_[1-4]|rangefinder|line|qwiic_[01]|exp_j[4-7]_([1-9]|1\d|20)|swd|button|reset|boot|power_switch|rgb_led|power|usb)$/;

export const isConnectorId = (id: string): boolean => CONNECTOR_ID.test(id);

/** A motor to add (no `id`) or to change (`id` of an existing motor, only the given fields). */
export interface MotorChange {
  id?: string;
  type?: MotorType;
  port?: string | null;
  label?: string;
  position?: Vec3;
  rotation?: Vec3;
}

/** A note to write on a connector; left-out `link` and `position` keep what the note had. */
export interface NoteChange {
  connector: string;
  text: string;
  link?: string;
  position?: Vec3;
}

export interface TwinChanges {
  chassis?: Chassis;
  /** Motor ids. */
  remove_motors?: string[];
  motors?: MotorChange[];
  /** Connector ids. */
  clear_notes?: string[];
  notes?: NoteChange[];
}

/** An unconnected motor with the lowest free id, in the first free slot beside the robot. */
export function newMotor(twin: TwinFile, type: MotorType): TwinMotor {
  const ids = new Set(twin.motors.map((m) => m.id));
  let n = 1;
  while (ids.has("m" + n)) n++;
  const taken = new Set(twin.motors.map((m) => JSON.stringify(m.position)));
  const position = MOTOR_SLOTS.find((p) => !taken.has(JSON.stringify(p))) ?? MOTOR_SLOTS[0];
  return { id: "m" + n, type, port: null, label: "Motor " + n, position, rotation: [0, 0, 0] };
}

function checkConnector(id: string): void {
  if (!isConnectorId(id)) {
    throw new Error(`Unknown connector "${id}". Examples: motor_l, motor_3, servo_1, rangefinder, line, qwiic_0, exp_j4_1 (header J4 pin 1).`);
  }
}

/**
 * Returns `twin` with the changes applied: removals first, so a port freed by one change can be
 * used by another. Throws an `Error` with a readable text when a change is not possible;
 * `twin` itself is never modified.
 */
export function applyTwinChanges(twin: TwinFile, changes: TwinChanges): TwinFile {
  const next: TwinFile = { ...twin, notes: { ...twin.notes }, motors: [...twin.motors] };
  if (changes.chassis) next.chassis = changes.chassis;

  for (const id of changes.remove_motors ?? []) {
    const index = next.motors.findIndex((m) => m.id === id);
    if (index < 0) throw new Error(`There is no motor "${id}".`);
    next.motors.splice(index, 1);
  }
  for (const { id, ...fields } of changes.motors ?? []) {
    if (fields.port) checkConnector(fields.port);
    // Left-out fields arrive as undefined and must not erase the motor's value.
    const patch = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
    if (id === undefined) {
      if (!fields.type) throw new Error("A new motor needs a type: xrp-motor or n20.");
      next.motors.push({ ...newMotor(next, fields.type), ...patch });
    } else {
      const index = next.motors.findIndex((m) => m.id === id);
      if (index < 0) throw new Error(`There is no motor "${id}". Leave out the id to add a motor.`);
      next.motors[index] = { ...next.motors[index], ...patch };
    }
  }

  for (const id of changes.clear_notes ?? []) delete next.notes[id];
  for (const { connector, text, link, position } of changes.notes ?? []) {
    checkConnector(connector);
    const note: TwinNote = { ...next.notes[connector], text };
    if (link !== undefined) note.link = link;
    if (position !== undefined) note.position = position;
    next.notes[connector] = note;
  }

  const problem = validateTwin(next);
  if (problem) throw new Error(problem);
  return next;
}
