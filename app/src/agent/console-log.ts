// Recent console output per robot, so agents can read it without asking the robot.
import type { ManagerPort } from "./robots.js";

/** Bytes kept per robot. */
export const CONSOLE_LOG_BYTES = 64 * 1024;

interface Ring {
  /** The most recent bytes (at most `CONSOLE_LOG_BYTES`). */
  data: Buffer;
  /** Total bytes ever received; `total - data.length` is the offset of `data[0]`. */
  total: number;
}

export class ConsoleLog {
  private readonly rings = new Map<string, Ring>();

  /**
   * Subscribes to every robot session once (`manager.onSession`); the manager's
   * session object keeps its listeners across transport switches.
   */
  constructor(manager: Pick<ManagerPort, "onSession">) {
    manager.onSession((robotId, session) => {
      session.onConsole((bytes) => this.push(robotId, bytes));
      // Program output reaches `run()`'s callback, not `onConsole`; the app's ManagedSession
      // forwards it through `onRunOutput` (a plain RobotSession has none).
      (session as { onRunOutput?: (cb: (d: Uint8Array) => void) => unknown }).onRunOutput?.((bytes) => this.push(robotId, bytes));
    });
  }

  private ring(robotId: string): Ring {
    let r = this.rings.get(robotId);
    if (!r) this.rings.set(robotId, (r = { data: Buffer.alloc(0), total: 0 }));
    return r;
  }

  private push(robotId: string, bytes: Uint8Array): void {
    const r = this.ring(robotId);
    r.total += bytes.length;
    const merged = Buffer.concat([r.data, bytes]);
    r.data = merged.length > CONSOLE_LOG_BYTES ? merged.subarray(merged.length - CONSOLE_LOG_BYTES) : merged;
  }

  /** The last `maxBytes` bytes as text (invalid UTF-8 becomes U+FFFD). */
  tail(robotId: string, maxBytes: number): string {
    const d = this.ring(robotId).data;
    return d.subarray(Math.max(0, d.length - maxBytes)).toString("utf8");
  }

  /** Total bytes received so far; pass it to `since` later. */
  mark(robotId: string): number {
    return this.ring(robotId).total;
  }

  /** Output received after `mark` (only what is still in the buffer if it overflowed). */
  since(robotId: string, mark: number): string {
    const r = this.ring(robotId);
    const start = Math.max(0, mark - (r.total - r.data.length));
    return r.data.subarray(start).toString("utf8");
  }
}
