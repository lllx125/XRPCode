// Sends the merged input state to the robot as official XPP gamepad updates.
// Protocol (XRPWeb behavior): on PROGRAM_START subscribe to `$gamepad.enabled`; the robot sets it
// while a program uses `Gamepad`; only then (we are "listening") are changed values sent, every 50 ms.
// Named inputs (issue #97) are custom variables the program declares (VAR_DEF, id >= 38).
import { XPP_FIRST_CUSTOM_ID, XPP_PERM, type RobotSession, type XppMessage } from "@xrpcode/core";
import { isVersionNewer } from "@/robot-setup/updates";
import type { InputState } from "./input-state";
import { buildNamedUpdate, buildUpdate, FORCE_FULL_UPDATE, GAMEPAD_ENABLED_ID, NEUTRAL, type NamedDef } from "./inputs";

export const SEND_INTERVAL_MS = 50;
/** A program running this long without PROGRAM_START on an old library triggers `onOldLibrary`. */
export const OLD_LIBRARY_DELAY_MS = 3000;
/** First XRPLib version with the XPP puppet. */
export const MIN_XPP_XRPLIB = "2.2.1";
/** How often `session.running` is checked (a local flag, no robot traffic). */
const WATCH_INTERVAL_MS = 250;

export class ControlSender {
  private enabled = false;
  private _listening = false;
  private lastSent: number[] = FORCE_FULL_UPDATE;
  /** Last named values sent (by variable name); a missing name counts as changed. */
  private lastNamed = new Map<string, number>();
  /** Writable custom variables the program declared, by name (without `$`). */
  private readonly defs = new Map<string, NamedDef>();
  /** Named inputs the shown layout uses (variable names without `$`). */
  private wanted = new Set<string>();
  /** True once this listening period already asked the robot to re-send its definitions. */
  private askedForDefs = false;
  private readonly defsCbs = new Set<() => void>();
  private sending = false;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private readonly watchTimer: ReturnType<typeof setInterval>;
  private runningSince: number | null = null;
  private warnedThisRun = false;
  private readonly listeningCbs = new Set<(listening: boolean) => void>();
  private readonly oldLibraryCbs = new Set<() => void>();
  private readonly cleanups: Array<() => void> = [];

  constructor(private readonly session: RobotSession, private readonly state: InputState) {
    this.cleanups.push(
      session.onXppActive((active) => (active ? this.onProgramStart() : this.onProgramEnd())),
      session.onXpp((msg) => {
        // Definitions are recorded at all times: the program announces them once, at start.
        if (msg.type === "var_def") this.onVarDef(msg);
        if (msg.type !== "var_update") return;
        for (const v of msg.values) if (v.id === GAMEPAD_ENABLED_ID) this.setEnabled(!!v.value);
      }),
    );
    if (session.xppActive) this.onProgramStart(); // bridge mounted while a program already runs

    // Safety: leaving the panel must never leave the robot driving.
    const neutral = () => this.neutralize();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") neutral();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", neutral);
    window.addEventListener("pagehide", neutral);
    this.cleanups.push(
      () => document.removeEventListener("visibilitychange", onVisibility),
      () => window.removeEventListener("blur", neutral),
      () => window.removeEventListener("pagehide", neutral),
    );

    this.watchTimer = setInterval(() => this.watchOldLibrary(), WATCH_INTERVAL_MS);
  }

  get listening(): boolean {
    return this._listening;
  }

  onListening(cb: (listening: boolean) => void): () => void {
    this.listeningCbs.add(cb);
    return () => this.listeningCbs.delete(cb);
  }

  /** Names of the writable custom variables the running program declared. */
  definedNames(): Set<string> {
    return new Set(this.defs.keys());
  }

  /** Called whenever the set of declared names changes. */
  onDefs(cb: () => void): () => void {
    this.defsCbs.add(cb);
    return () => this.defsCbs.delete(cb);
  }

  /**
   * The named inputs (variable names without `$`) the current layout uses. If some have no
   * definition while listening, the robot is asked once to announce them again.
   */
  setWantedNames(names: Set<string>): void {
    this.wanted = new Set(names);
    this.requestMissingDefs();
  }

  /** Called at most once per run when the program does not speak XPP and the library is too old. */
  onOldLibrary(cb: () => void): () => void {
    this.oldLibraryCbs.add(cb);
    return () => this.oldLibraryCbs.delete(cb);
  }

  dispose(): void {
    this.neutralize();
    clearInterval(this.watchTimer);
    this.setEnabled(false);
    for (const c of this.cleanups.splice(0)) c();
    this.listeningCbs.clear();
    this.oldLibraryCbs.clear();
    this.defsCbs.clear();
  }

  /** Records a custom variable the client may write (WRITE_ONLY or READ_WRITE). */
  private onVarDef(msg: Extract<XppMessage, { type: "var_def" }>): void {
    const writable = msg.permissions === XPP_PERM.WRITE_ONLY || msg.permissions === XPP_PERM.READ_WRITE;
    if (!writable || msg.id < XPP_FIRST_CUSTOM_ID) return;
    this.defs.set(msg.name, { id: msg.id, varType: msg.varType });
    this.lastNamed.delete(msg.name); // its current value is sent on the next tick
    for (const cb of [...this.defsCbs]) cb();
  }

  /** While listening, asks the robot (once per listening period) to re-send VAR_DEFs we miss. */
  private requestMissingDefs(): void {
    if (!this._listening || this.askedForDefs) return;
    for (const name of this.wanted) {
      if (!this.defs.has(name)) {
        this.askedForDefs = true;
        // The official puppet answers PROGRAM_START from the client with all its VAR_DEFs.
        this.session.sendXpp({ type: "program_start" }).catch(() => {});
        return;
      }
    }
  }

  private onProgramStart(): void {
    this.enabled = false;
    this.session.sendXpp({ type: "subscribe", id: GAMEPAD_ENABLED_ID, rateHz: 1 }).catch(() => {});
  }

  private onProgramEnd(): void {
    this.setEnabled(false);
    // The next program announces its own variables.
    if (this.defs.size > 0) {
      this.defs.clear();
      this.lastNamed.clear();
      for (const cb of [...this.defsCbs]) cb();
    }
    // Only meaningful if the session is still active (sendXpp is a no-op otherwise).
    if (this.session.xppActive) this.session.sendXpp({ type: "unsubscribe", id: GAMEPAD_ENABLED_ID }).catch(() => {});
  }

  /** `$gamepad.enabled` changed: start or stop listening. */
  private setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (enabled === this._listening) return;
    this._listening = enabled;
    if (enabled) {
      // Send every input once so the robot starts from the panel's real state.
      this.lastSent = FORCE_FULL_UPDATE;
      this.lastNamed = new Map();
      this.askedForDefs = false;
      this.tickTimer = setInterval(() => void this.tick(), SEND_INTERVAL_MS);
    } else if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    for (const cb of [...this.listeningCbs]) cb(enabled);
    if (enabled) this.requestMissingDefs();
  }

  /** Standard changes plus named changes in one `var_update` (null when nothing changed). */
  private buildMessage(values: number[], named: Map<string, number>): XppMessage | null {
    const std = buildUpdate(values, this.lastSent);
    const extra = buildNamedUpdate(named, this.lastNamed, this.defs);
    if (!extra.length) return std;
    return { type: "var_update", values: [...(std?.type === "var_update" ? std.values : []), ...extra] };
  }

  /** One 50 ms tick: send what changed; a send still in progress skips the tick. */
  private async tick(): Promise<void> {
    if (!this._listening || this.sending) return;
    const values = this.state.values();
    const named = this.state.namedValues();
    const msg = this.buildMessage(values, named);
    if (!msg) return;
    const defsAtBuild = new Map(this.defs);
    this.sending = true;
    try {
      await this.session.sendXpp(msg);
      // Only after the send resolved. A def that arrived during the send stays "changed".
      this.lastSent = values;
      for (const [name, v] of named) {
        const def = defsAtBuild.get(name);
        if (def && def === this.defs.get(name)) this.lastNamed.set(name, v);
      }
    } catch {
      /* connection problems surface elsewhere; retry on the next tick */
    } finally {
      this.sending = false;
    }
  }

  /** Resets all inputs and immediately sends one all-neutral update when listening. */
  private neutralize(): void {
    this.state.resetAll();
    if (!this._listening) return;
    // After `resetAll()` the named values are the rest values.
    const named = this.state.namedValues();
    const msg = this.buildMessage(NEUTRAL, named);
    if (!msg) return;
    this.lastSent = [...NEUTRAL];
    for (const [name, v] of named) if (this.defs.has(name)) this.lastNamed.set(name, v);
    this.session.sendXpp(msg).catch(() => {});
  }

  /** Detects a program that runs without XPP on an XRPLib older than 2.2.1. */
  private watchOldLibrary(): void {
    const s = this.session;
    if (!s.running) {
      this.runningSince = null;
      this.warnedThisRun = false;
      return;
    }
    this.runningSince ??= Date.now();
    if (this.warnedThisRun || s.xppActive || Date.now() - this.runningSince < OLD_LIBRARY_DELAY_MS) return;
    this.warnedThisRun = true;
    s.info()
      .then((info) => {
        if (!info.xrplib || isVersionNewer(MIN_XPP_XRPLIB, info.xrplib)) {
          for (const cb of [...this.oldLibraryCbs]) cb();
        }
      })
      .catch(() => {});
  }
}
