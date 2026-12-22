// The robot's `/lib/xrpcode/twin.json`: notes on connectors, motors, and the custom model
// reference. Parsing is strict (an invalid file is replaced by an empty twin) so the UI
// never has to handle half-valid data. See specs/digital-twin.md -> twin-file.ts.
import { utf8Encode } from "../connection/platform";

/** The host's `URL` class, which this package's plain ES library does not declare. */
interface UrlHost {
  URL: new (url: string) => { protocol: string };
}

/** Hard size limit of the file on the robot (minimal robot rule). */
export const MAX_TWIN_BYTES = 8 * 1024;
export const MAX_NOTE_CHARS = 500;
export const MAX_MOTORS = 4;
/** Ids of the board's motor connectors (kind `motor` in board-map.json). */
export const MOTOR_PORT_IDS = ["motor_l", "motor_r", "motor_3", "motor_4"] as const;

export type MotorType = "xrp-motor" | "n20";
/** What the page shows: the standard XRP chassis, the board alone, or the custom model. */
export type Chassis = "standard" | "none" | "custom";
export type Vec3 = [number, number, number];

export interface TwinNote {
  text: string;
  link?: string;
  /** Where the note's card floats in the scene (m); missing → just above its port (issue #101). */
  position?: Vec3;
}

export interface TwinMotor {
  id: string;
  type: MotorType;
  /** A motor connector id, or null when the motor is not connected. */
  port: string | null;
  label: string;
  position: Vec3;
  rotation: Vec3;
}

/** Where the XRP board sits on a freshly imported custom chassis (#113); every save resets to this. */
export const DEFAULT_BOARD_PLACEMENT: { position: Vec3; rotation: Vec3 } = { position: [0, 0.06, 0], rotation: [0, 0, 0] };

export interface TwinModel {
  sha256: string;
  name: string;
  bytes: number;
  transform: { scale: number; rotation: Vec3; position: Vec3 };
  board: { position: Vec3; rotation: Vec3 };
}

export interface TwinFile {
  version: 1;
  notes: Record<string, TwinNote>;
  motors: TwinMotor[];
  /** Which chassis the page shows (issue #99). */
  chassis: Chassis;
  /** The stored custom model reference; kept while another chassis is shown. */
  model: TwinModel | null;
  /** Unix seconds of the last change; the newer of cache and robot wins. */
  updated: number;
}

/** Thrown by `serializeTwin` when the file would exceed 8 KB; the UI says "Too many notes". */
export class TwinTooLargeError extends Error {
  constructor(public readonly bytes: number) {
    super(`twin.json would be ${bytes} bytes (limit ${MAX_TWIN_BYTES})`);
    this.name = "TwinTooLargeError";
  }
}

export function emptyTwin(): TwinFile {
  return { version: 1, notes: {}, motors: [], chassis: "standard", model: null, updated: 0 };
}

/** A link is an `https://` URL or a site path under `/docs/`. */
export function isValidLink(link: string): boolean {
  if (link.startsWith("/docs/")) return !link.includes("//") && !/\s/.test(link);
  try {
    const u = new (globalThis as unknown as UrlHost).URL(link);
    return u.protocol === "https:";
  } catch {
    return false;
  }
}

const isVec3 = (v: unknown): v is Vec3 =>
  Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number" && Number.isFinite(n));

/**
 * Returns the first problem found in `t`, or null when it is valid. Used by `parseTwin`
 * and by the UI before it accepts an edit.
 */
export function validateTwin(t: TwinFile): string | null {
  for (const [id, note] of Object.entries(t.notes)) {
    if (note.text.length > MAX_NOTE_CHARS) return `Note ${id} is longer than ${MAX_NOTE_CHARS} characters`;
    if (note.link !== undefined && !isValidLink(note.link)) return `Note ${id} has an invalid link`;
  }
  if (t.chassis === "custom" && !t.model) return "Custom chassis without a model";
  if (t.motors.length > MAX_MOTORS) return `At most ${MAX_MOTORS} motors`;
  const used = new Set<string>();
  for (const m of t.motors) {
    if (m.port !== null) {
      // Any board connector may take a motor (issue #101), so only the id's shape is checked.
      if (m.port.length === 0 || m.port.length > 64) return `Invalid port id on motor ${m.id}`;
      if (used.has(m.port)) return `Two motors on ${m.port}`;
      used.add(m.port);
    }
  }
  return null;
}

/** Copies only the known fields of a parsed JSON value; null when its shape is wrong. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- untrusted JSON, checked field by field
function pick(raw: any): TwinFile | null {
  if (!raw || typeof raw !== "object" || raw.version !== 1) return null;
  const notes: Record<string, TwinNote> = {};
  if (raw.notes !== undefined) {
    if (typeof raw.notes !== "object" || raw.notes === null) return null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untrusted JSON
    for (const [id, n] of Object.entries<any>(raw.notes)) {
      if (!n || typeof n.text !== "string") return null;
      if (n.link !== undefined && typeof n.link !== "string") return null;
      if (n.position !== undefined && !isVec3(n.position)) return null;
      const note: TwinNote = { text: n.text };
      if (n.link !== undefined) note.link = n.link;
      if (n.position !== undefined) note.position = n.position;
      notes[id] = note;
    }
  }
  const motors: TwinMotor[] = [];
  if (raw.motors !== undefined) {
    if (!Array.isArray(raw.motors)) return null;
    for (const m of raw.motors) {
      if (!m || typeof m.id !== "string" || (m.type !== "xrp-motor" && m.type !== "n20")) return null;
      if (m.port !== null && typeof m.port !== "string") return null;
      if (typeof m.label !== "string" || !isVec3(m.position) || !isVec3(m.rotation)) return null;
      motors.push({ id: m.id, type: m.type, port: m.port, label: m.label, position: m.position, rotation: m.rotation });
    }
  }
  let model: TwinModel | null = null;
  if (raw.model !== undefined && raw.model !== null) {
    const m = raw.model;
    const t = m.transform;
    const b = m.board;
    if (typeof m.sha256 !== "string" || typeof m.name !== "string" || typeof m.bytes !== "number") return null;
    if (!t || typeof t.scale !== "number" || !isVec3(t.rotation) || !isVec3(t.position)) return null;
    if (!b || !isVec3(b.position) || !isVec3(b.rotation)) return null;
    model = {
      sha256: m.sha256,
      name: m.name,
      bytes: m.bytes,
      transform: { scale: t.scale, rotation: t.rotation, position: t.position },
      board: { position: b.position, rotation: b.rotation },
    };
  }
  // Files written before issue #99 have no `chassis`: a model meant the custom chassis.
  let chassis: Chassis = model ? "custom" : "standard";
  if (raw.chassis !== undefined) {
    if (raw.chassis !== "standard" && raw.chassis !== "none" && raw.chassis !== "custom") return null;
    chassis = raw.chassis;
  }
  const updated = typeof raw.updated === "number" ? raw.updated : 0;
  return { version: 1, notes, motors, chassis, model, updated };
}

/** Parses the file text; invalid or missing content gives `emptyTwin()`. Unknown fields are dropped. */
export function parseTwin(text: string | null | undefined): TwinFile {
  if (!text) return emptyTwin();
  try {
    const t = pick(JSON.parse(text));
    return t && validateTwin(t) === null ? t : emptyTwin();
  } catch {
    return emptyTwin();
  }
}

/** Compact JSON text of the file; throws `TwinTooLargeError` above 8 KB. */
export function serializeTwin(t: TwinFile): string {
  const text = JSON.stringify(t);
  const bytes = utf8Encode(text).length;
  if (bytes > MAX_TWIN_BYTES) throw new TwinTooLargeError(bytes);
  return text;
}
