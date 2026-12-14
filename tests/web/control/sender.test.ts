import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { XppMessage } from "@xrpcode/core";

vi.mock("@/robot-setup/updates", () => ({
  isVersionNewer: (a: string, b: string) => {
    const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
    return false;
  },
}));

import { InputState } from "../../../web/src/control/input-state";
import { GAMEPAD_ENABLED_ID } from "../../../web/src/control/inputs";
import { ControlSender } from "../../../web/src/control/sender";

/** Minimal RobotSession stand-in with controllable XPP events. */
function mockSession(xrplib: string | null = "2.2.1") {
  const xppCbs = new Set<(m: XppMessage) => void>();
  const activeCbs = new Set<(a: boolean) => void>();
  const s: any = {
    running: false,
    xppActive: false,
    sent: [] as XppMessage[],
    sendXpp: vi.fn(async (m: XppMessage) => void s.sent.push(m)),
    info: vi.fn(async () => ({ xrplib })),
    onXpp: (cb: any) => (xppCbs.add(cb), () => xppCbs.delete(cb)),
    onXppActive: (cb: any) => (activeCbs.add(cb), () => activeCbs.delete(cb)),
    setActive(a: boolean) {
      s.xppActive = a;
      activeCbs.forEach((cb) => cb(a));
    },
    emit: (m: XppMessage) => xppCbs.forEach((cb) => cb(m)),
    enable: (v: boolean) => s.emit({ type: "var_update", values: [{ id: GAMEPAD_ENABLED_ID, type: 3, value: v }] }),
  };
  return s;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const updates = (s: any) => s.sent.filter((m: XppMessage) => m.type === "var_update");

describe("ControlSender", () => {
  it("subscribes on PROGRAM_START and stays silent until $gamepad.enabled = true", async () => {
    const s = mockSession(), state = new InputState();
    const sender = new ControlSender(s, state);
    s.setActive(true);
    expect(s.sent).toEqual([{ type: "subscribe", id: 19, rateHz: 1 }]);
    state.set("touch", 0, 1);
    await vi.advanceTimersByTimeAsync(200);
    expect(updates(s)).toHaveLength(0);

    s.enable(true);
    expect(sender.listening).toBe(true);
    await vi.advanceTimersByTimeAsync(50);
    expect(updates(s)).toHaveLength(1);
    expect(updates(s)[0].values).toHaveLength(18); // full update first
    sender.dispose();
  });

  it("then sends only changes, at most one per 50 ms tick", async () => {
    const s = mockSession(), state = new InputState();
    const sender = new ControlSender(s, state);
    s.setActive(true);
    s.enable(true);
    await vi.advanceTimersByTimeAsync(50);
    s.sent.length = 0;
    state.set("touch", 4, 1);
    state.set("touch", 5, 1);
    await vi.advanceTimersByTimeAsync(49);
    expect(s.sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(updates(s)).toHaveLength(1);
    expect(updates(s)[0].values.map((v: any) => v.id)).toEqual([5, 6]);
    await vi.advanceTimersByTimeAsync(200);
    expect(updates(s)).toHaveLength(1); // nothing changed
    sender.dispose();
  });

  it("a pending send skips ticks", async () => {
    const s = mockSession(), state = new InputState();
    let release!: () => void;
    s.sendXpp = vi.fn((m: XppMessage) => (m.type === "var_update" ? new Promise<void>((r) => (release = r)) : Promise.resolve()));
    const sender = new ControlSender(s, state);
    s.setActive(true);
    s.enable(true);
    await vi.advanceTimersByTimeAsync(50);
    const calls = () => s.sendXpp.mock.calls.filter((c: any) => c[0].type === "var_update").length;
    expect(calls()).toBe(1);
    state.set("touch", 4, 1);
    await vi.advanceTimersByTimeAsync(300);
    expect(calls()).toBe(1);
    release();
    await vi.advanceTimersByTimeAsync(50);
    expect(calls()).toBe(2);
    sender.dispose();
  });

  it("sends an all-neutral update and resets the state when the page is hidden", async () => {
    const s = mockSession(), state = new InputState();
    const sender = new ControlSender(s, state);
    s.setActive(true);
    s.enable(true);
    state.set("touch", 0, 1);
    await vi.advanceTimersByTimeAsync(50);
    s.sent.length = 0;
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(state.values()[0]).toBe(0);
    expect(updates(s)).toHaveLength(1);
    expect(updates(s)[0].values).toEqual([{ id: 1, type: 2, value: 0 }]);
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    sender.dispose();
  });

  it("stops sending on enabled = false and on PROGRAM_END", async () => {
    const s = mockSession(), state = new InputState();
    const sender = new ControlSender(s, state);
    s.setActive(true);
    s.enable(true);
    await vi.advanceTimersByTimeAsync(50);
    s.enable(false);
    expect(sender.listening).toBe(false);
    s.sent.length = 0;
    state.set("touch", 0, 1);
    await vi.advanceTimersByTimeAsync(200);
    expect(s.sent).toHaveLength(0);
    s.enable(true);
    s.setActive(false);
    expect(sender.listening).toBe(false);
    sender.dispose();
  });

  it("reports an old library once per run when no PROGRAM_START arrives within 3 s", async () => {
    const s = mockSession("2.1.4"), state = new InputState();
    const sender = new ControlSender(s, state);
    const cb = vi.fn();
    sender.onOldLibrary(cb);
    s.running = true;
    await vi.advanceTimersByTimeAsync(2500);
    expect(cb).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1500);
    expect(cb).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(cb).toHaveBeenCalledTimes(1);
    sender.dispose();
  });

  it("does not report when the library has XPP", async () => {
    const s = mockSession("2.2.1"), state = new InputState();
    const sender = new ControlSender(s, state);
    const cb = vi.fn();
    sender.onOldLibrary(cb);
    s.running = true;
    await vi.advanceTimersByTimeAsync(4000);
    expect(cb).not.toHaveBeenCalled();
    sender.dispose();
  });
});

describe("ControlSender named inputs (issue #97)", () => {
  const def = (id = 38, permissions = 2) =>
    ({ type: "var_def", name: "lights", varType: 3, permissions, id }) as unknown as XppMessage;

  it("sends a named value once a write-capable definition has arrived, and ignores read-only ones", async () => {
    const s = mockSession(), state = new InputState();
    const sender = new ControlSender(s, state);
    s.setActive(true);
    s.emit(def(39, 1)); // read-only: ignored
    expect(sender.definedNames().size).toBe(0);
    s.emit(def());
    expect([...sender.definedNames()]).toEqual(["lights"]);
    s.enable(true);
    state.defineNamed("lights", 0);
    state.setNamed("touch", "lights", 1);
    await vi.advanceTimersByTimeAsync(60);
    const sent = updates(s).flatMap((m: any) => m.values).filter((v: any) => v.id === 38);
    expect(sent.at(-1)).toEqual({ id: 38, type: 3, value: true });
    sender.dispose();
  });

  it("setWantedNames asks the program to announce missing definitions once", async () => {
    const s = mockSession(), state = new InputState();
    const sender = new ControlSender(s, state);
    s.setActive(true);
    s.enable(true);
    sender.setWantedNames(new Set(["lights"]));
    sender.setWantedNames(new Set(["lights"]));
    expect(s.sent.filter((m: XppMessage) => m.type === "program_start")).toHaveLength(1);
    s.emit(def());
    await vi.advanceTimersByTimeAsync(60);
    sender.dispose();
  });

  it("clears the definitions when the program ends", () => {
    const s = mockSession(), state = new InputState();
    const sender = new ControlSender(s, state);
    s.setActive(true);
    s.emit(def());
    s.setActive(false);
    expect(sender.definedNames().size).toBe(0);
    sender.dispose();
  });
});
