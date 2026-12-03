// Sends the merged input state to the robot as official XPP gamepad updates.
// Protocol (XRPWeb behavior): on PROGRAM_START subscribe to `$gamepad.enabled`; the robot sets it
// while a program uses `Gamepad`; only then (we are "listening") are changed values sent, every 50 ms.
import type { RobotSession } from "@xrpcode/core";
import { isVersionNewer } from "@/robot-setup/updates";
import type { InputState } from "./input-state";
import { buildUpdate, FORCE_FULL_UPDATE, GAMEPAD_ENABLED_ID, NEUTRAL } from "./inputs";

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
  }

  private onProgramStart(): void {
    this.enabled = false;
    this.session.sendXpp({ type: "subscribe", id: GAMEPAD_ENABLED_ID, rateHz: 1 }).catch(() => {});
  }

  private onProgramEnd(): void {
    this.setEnabled(false);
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
      this.tickTimer = setInterval(() => void this.tick(), SEND_INTERVAL_MS);
    } else if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    for (const cb of [...this.listeningCbs]) cb(enabled);
  }

  /** One 50 ms tick: send what changed; a send still in progress skips the tick. */
  private async tick(): Promise<void> {
    if (!this._listening || this.sending) return;
    const values = this.state.values();
    const msg = buildUpdate(values, this.lastSent);
    if (!msg) return;
    this.sending = true;
    try {
      await this.session.sendXpp(msg);
      this.lastSent = values; // only after the send resolved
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
    const msg = buildUpdate(NEUTRAL, this.lastSent);
    if (!msg) return;
    this.lastSent = [...NEUTRAL];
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
