// Shared helpers of the workspace tests: a FakeRobot that understands the sync
// snippets, a session on it, and a fake ConnectionManager.
import { createHash } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ReplRobotSession, isSystemPath, parseSnippetCall, type RobotSession, type RobotSummary } from "@xrpcode/core";
import { FakeRobot, type FakeRobotOptions } from "../../core/connection/fake-robot";
import { snippetHash, snippetWalk } from "../../../app/src/workspace/snippets";

export const tempDir = () => mkdtemp(join(tmpdir(), "xrpcode-ws-"));

/** Lines printed by the fake for each snippet are kept here so tests can inspect them. */
export interface SyncFake {
  fake: FakeRobot;
  session: ReplRobotSession;
  /** Robot paths hashed so far (from the hash snippets, in order). */
  hashed: string[];
}

/** A FakeRobot whose files can be walked and hashed like the real snippets do. */
export async function makeRobot(files: Record<string, string>, opts: FakeRobotOptions = {}): Promise<SyncFake> {
  const fake = new FakeRobot({ files, ...opts });
  const hashed: string[] = [];
  fake.handle(parseSnippetCall(snippetWalk())!.template, (_code, ctx) => {
    const skip = String(ctx.args![1]).split("\n");
    for (const [path, data] of fake.files) {
      if (skip.some((s) => path === s || path.startsWith(s + "/")) || isSystemPath(path)) continue;
      ctx.print(`${path}\t${data.length}`);
    }
  });
  fake.handle(parseSnippetCall(snippetHash(["/x"]))!.template, (_code, ctx) => {
    for (const p of String(ctx.args![0]).split("\n")) {
      hashed.push(p);
      const data = fake.files.get(p);
      ctx.print(`${p}\t${data ? createHash("sha256").update(data).digest("hex") : "-"}`);
    }
  });
  await fake.transport.open();
  return { fake, session: new ReplRobotSession(fake.transport), hashed };
}

/** A minimal ConnectionManager: summaries, sessions and `onSession` callbacks. */
export class FakeConnections {
  sessions = new Map<string, RobotSession>();
  robots: { id: string; name: string; shortId: string }[] = [];
  private listeners = new Set<(id: string, s: RobotSession) => void>();

  summaries(): RobotSummary[] {
    return this.robots.map((r) => ({ ...r, model: null, transports: {}, best: null, connection: null, running: null, lastSeen: null }));
  }
  session(id: string): RobotSession | null {
    return this.sessions.get(id) ?? null;
  }
  onSession(cb: (id: string, s: RobotSession) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
  /** Simulates the first connection of a robot. */
  connect(id: string, s: RobotSession): void {
    this.sessions.set(id, s);
    for (const l of this.listeners) l(id, s);
  }
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
