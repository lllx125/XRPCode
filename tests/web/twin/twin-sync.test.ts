import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CurrentRobot } from "@/site/RobotContext";
import { emptyTwin, serializeTwin, type TwinFile } from "@/twin/twin-file";
import { requestTwinReload } from "@/twin/reload";
import { useTwin } from "@/twin/twin-sync";

const enc = (t: TwinFile) => new TextEncoder().encode(serializeTwin(t));

/** A fake RobotSession with only the methods Digital Twin uses. */
function makeSession(remote: TwinFile | null) {
  return {
    running: false,
    readFile: vi.fn(async () => {
      if (!remote) throw new Error("not_found");
      return enc(remote);
    }),
    writeFile: vi.fn(async () => {}),
  };
}

function robotOf(session: ReturnType<typeof makeSession> | null, running = false, state: CurrentRobot["state"] = "connected"): CurrentRobot {
  return {
    slug: "x-1234",
    robotId: "rid",
    state,
    session: session as never,
    summary: { running } as never,
  };
}

const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});
afterEach(() => vi.useRealTimers());

describe("useTwin", () => {
  it("reads the robot file exactly once and lets the newer copy win", async () => {
    const remote = { ...emptyTwin(), updated: 200, notes: { a: { text: "remote" } } };
    localStorage.setItem("xrpcode.twin.rid", JSON.stringify({ ...emptyTwin(), updated: 100, notes: { a: { text: "cache" } } }));
    const session = makeSession(remote);
    const { result, rerender } = renderHook(({ r }) => useTwin(r), { initialProps: { r: robotOf(session) } });
    await flush();
    rerender({ r: robotOf(session) });
    await flush();
    expect(session.readFile).toHaveBeenCalledTimes(1);
    expect(result.current.twin.notes.a.text).toBe("remote");
    expect(result.current.source).toBe("robot");
  });

  it("takes the robot's copy when the agent changed it (#188)", async () => {
    const session = makeSession({ ...emptyTwin(), updated: 100 });
    const robot = robotOf(session);
    const { result } = renderHook(() => useTwin(robot));
    await flush();
    act(() => result.current.update((t) => ({ ...t, notes: { x: { text: "unsaved" } } })));
    session.readFile.mockResolvedValue(enc({ ...emptyTwin(), updated: 200, notes: { a: { text: "agent" } } }));
    act(() => requestTwinReload("another robot"));
    await flush();
    expect(session.readFile).toHaveBeenCalledTimes(1);
    act(() => requestTwinReload("rid"));
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(result.current.twin.notes).toEqual({ a: { text: "agent" } });
    expect(session.writeFile).not.toHaveBeenCalled();
  });

  it("writes a newer cache back to the robot", async () => {
    localStorage.setItem("xrpcode.twin.rid", JSON.stringify({ ...emptyTwin(), updated: 300, notes: { a: { text: "cache" } } }));
    const session = makeSession({ ...emptyTwin(), updated: 100 });
    renderHook(() => useTwin(robotOf(session)));
    await flush();
    expect(session.writeFile).toHaveBeenCalledTimes(1);
    expect(new TextDecoder().decode((session.writeFile.mock.calls[0] as any)[1])).toContain("cache");
  });

  it("writes the cache at once and the robot once, 2 s after a burst of changes", async () => {
    const session = makeSession(null);
    const robot = robotOf(session);
    const { result } = renderHook(() => useTwin(robot));
    await flush();
    for (const text of ["a", "ab", "abc"]) {
      act(() => result.current.update((t) => ({ ...t, notes: { x: { text } } })));
      await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    }
    expect(JSON.parse(localStorage.getItem("xrpcode.twin.rid")!).notes.x.text).toBe("abc");
    expect(session.writeFile).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(session.writeFile).toHaveBeenCalledTimes(1);
    expect(result.current.saved).toBe("saved");
  });

  it("keeps saves pending while a program runs and writes when idle", async () => {
    const session = makeSession(null);
    const { result, rerender } = renderHook(({ r }) => useTwin(r), { initialProps: { r: robotOf(session, true) } });
    await flush();
    expect(session.readFile).not.toHaveBeenCalled(); // no commands while running
    act(() => result.current.update((t) => ({ ...t, notes: { x: { text: "hi" } } })));
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(session.writeFile).not.toHaveBeenCalled();
    expect(result.current.saved).toBe("pending");
    rerender({ r: robotOf(session, false) });
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(session.writeFile).toHaveBeenCalledTimes(1);
    expect(result.current.saved).toBe("saved");
  });

  it("refuses an edit that would exceed 8 KB", async () => {
    const session = makeSession(null);
    const { result } = renderHook(() => useTwin(robotOf(session)));
    await flush();
    act(() =>
      result.current.update((t) => {
        const notes: TwinFile["notes"] = {};
        for (let i = 0; i < 20; i++) notes["n" + i] = { text: "y".repeat(500) };
        return { ...t, notes };
      }),
    );
    expect(result.current.error).toBe("Too many notes");
    expect(result.current.twin.notes).toEqual({});
  });
});
