import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CurrentRobot } from "@/site/RobotContext";
import { modelStore, sha256Hex } from "@/twin/model-store";
import {
  downloadRobotModel,
  MAX_ROBOT_MODEL_BYTES,
  RobotModelMissingError,
  RobotModelTooLargeError,
  robotModelBudget,
  ROBOT_MODEL_PATH,
  uploadRobotModel,
  useRobotModel,
} from "@/twin/robot-model-file";
import type { TwinFile } from "@/twin/twin-file";

/** A fake RobotSession with the methods robot-model-file uses. `files` maps path -> bytes. */
function makeSession(opts: { free?: number; files?: Record<string, Uint8Array> } = {}) {
  const files = { ...(opts.files ?? {}) };
  return {
    running: false,
    files,
    exec: vi.fn(async () => ({ stdout: String(opts.free ?? 5_000_000) + "\r\n", stderr: "" })),
    mkdir: vi.fn(async () => {}),
    writeFile: vi.fn(async (path: string, data: Uint8Array, onProgress?: (d: number, t: number) => void) => {
      files[path] = data;
      onProgress?.(data.length, data.length);
    }),
    readFile: vi.fn(async (path: string, onProgress?: (d: number, t: number) => void) => {
      if (!files[path]) throw Object.assign(new Error("not_found"), { code: "not_found" });
      onProgress?.(files[path].length, files[path].length);
      return files[path];
    }),
    listDir: vi.fn(async () =>
      Object.entries(files).map(([p, d]) => ({ name: p.split("/").pop()!, type: "file" as const, size: d.length })),
    ),
  };
}
type FakeSession = ReturnType<typeof makeSession>;

const robotOf = (session: FakeSession | null, robotId: string, running = false): CurrentRobot => ({
  slug: "x-1234",
  robotId,
  state: session ? "connected" : "disconnected",
  session: session as never,
  summary: { running } as never,
});

async function modelOf(bytes: Uint8Array): Promise<NonNullable<TwinFile["model"]>> {
  return {
    sha256: await sha256Hex(bytes),
    name: "my-xrp.glb",
    bytes: bytes.length,
    transform: { scale: 1, rotation: [0, 0, 0], position: [0, 0, 0] },
    board: { position: [0, 0.06, 0], rotation: [0, 0, 0] },
  };
}

const BYTES = new Uint8Array([1, 2, 3, 4, 5]);
let n = 0;
let robotId: string; // a fresh id per test: the hook remembers migrations per robot and file
beforeEach(() => {
  robotId = "robot-" + n++;
});

describe("robotModelBudget", () => {
  it("is free + current - 256 KiB, capped at 1 MiB and floored at 0", async () => {
    expect(await robotModelBudget(makeSession({ free: 900_000 }) as never)).toBe(637_856);
    expect(await robotModelBudget(makeSession({ free: 5_000_000 }) as never)).toBe(1_048_576);
    expect(await robotModelBudget(makeSession({ free: 100_000 }) as never)).toBe(0);
    expect(await robotModelBudget(makeSession({ free: 500_000 }) as never, 300_000)).toBe(537_856);
  });
});

describe("uploadRobotModel", () => {
  it("creates /lib/xrpcode and writes the model", async () => {
    const s = makeSession();
    await uploadRobotModel(s as never, BYTES);
    expect(s.mkdir).toHaveBeenCalledWith("/lib/xrpcode");
    expect(s.writeFile).toHaveBeenCalledWith(ROBOT_MODEL_PATH, BYTES, undefined);
  });

  it("refuses more than 1 MiB without writing", async () => {
    const s = makeSession();
    await expect(uploadRobotModel(s as never, new Uint8Array(MAX_ROBOT_MODEL_BYTES + 1))).rejects.toBeInstanceOf(RobotModelTooLargeError);
    expect(s.writeFile).not.toHaveBeenCalled();
  });
});

describe("downloadRobotModel", () => {
  it("returns the bytes when the SHA-256 matches", async () => {
    const s = makeSession({ files: { [ROBOT_MODEL_PATH]: BYTES } });
    expect(await downloadRobotModel(s as never, await sha256Hex(BYTES))).toBe(BYTES);
  });

  it("throws RobotModelMissingError for another file or no file", async () => {
    const other = makeSession({ files: { [ROBOT_MODEL_PATH]: new Uint8Array([9]) } });
    await expect(downloadRobotModel(other as never, await sha256Hex(BYTES))).rejects.toBeInstanceOf(RobotModelMissingError);
    await expect(downloadRobotModel(makeSession() as never, await sha256Hex(BYTES))).rejects.toBeInstanceOf(RobotModelMissingError);
  });
});

describe("useRobotModel", () => {
  it("uses the cache without reading the robot", async () => {
    const model = await modelOf(BYTES);
    await modelStore.putModel(robotId, model.sha256, BYTES);
    const s = makeSession({ files: { [ROBOT_MODEL_PATH]: BYTES } });
    const { result } = renderHook(() => useRobotModel(robotOf(s, robotId), model));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect([...result.current.bytes!]).toEqual([...BYTES]);
    expect(s.readFile).not.toHaveBeenCalled();
  });

  it("downloads from an idle robot and fills the cache", async () => {
    const model = await modelOf(BYTES);
    const s = makeSession({ files: { [ROBOT_MODEL_PATH]: BYTES } });
    const { result } = renderHook(() => useRobotModel(robotOf(s, robotId), model));
    expect(result.current.status).toBe("downloading");
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect((await modelStore.getModel(robotId))?.sha256).toBe(model.sha256);
  });

  it("is offline without a session and busy while a program runs, then loads when it stops", async () => {
    const model = await modelOf(BYTES);
    const off = renderHook(() => useRobotModel(robotOf(null, robotId), model));
    await waitFor(() => expect(off.result.current.status).toBe("offline"));

    const s = makeSession({ files: { [ROBOT_MODEL_PATH]: BYTES } });
    const { result, rerender } = renderHook(({ r }) => useRobotModel(r, model), { initialProps: { r: robotOf(s, robotId, true) } });
    await waitFor(() => expect(result.current.status).toBe("busy"));
    expect(s.readFile).not.toHaveBeenCalled();
    rerender({ r: robotOf(s, robotId, false) });
    await waitFor(() => expect(result.current.status).toBe("ready"));
  });

  it("reports missing when neither the cache nor the robot has the file, too-large above 1 MiB", async () => {
    const model = await modelOf(BYTES);
    const s = makeSession();
    const { result } = renderHook(() => useRobotModel(robotOf(s, robotId), model));
    await waitFor(() => expect(result.current.status).toBe("missing"));

    const big = renderHook(() => useRobotModel(robotOf(makeSession(), robotId + "b"), { ...model, bytes: MAX_ROBOT_MODEL_BYTES + 1 }));
    await waitFor(() => expect(big.result.current.status).toBe("too-large"));
  });

  it("uploads a cached legacy model once", async () => {
    const model = await modelOf(BYTES);
    await modelStore.putModel(robotId, model.sha256, BYTES);
    const s = makeSession({ free: 5_000_000 });
    const { result, rerender } = renderHook(({ r }) => useRobotModel(r, model), { initialProps: { r: robotOf(s, robotId) } });
    await waitFor(() => expect(s.writeFile).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.saving).toBe(false));
    rerender({ r: robotOf(s, robotId) });
    await act(async () => {});
    expect(s.writeFile).toHaveBeenCalledTimes(1);
  });

  it("keeps a too-large legacy model on this computer with a notice", async () => {
    const model = await modelOf(BYTES);
    await modelStore.putModel(robotId, model.sha256, BYTES);
    const s = makeSession({ free: 100_000 }); // budget 0
    const { result } = renderHook(() => useRobotModel(robotOf(s, robotId), model));
    await waitFor(() => expect(result.current.notice).toMatch(/only on this computer/));
    expect(result.current.status).toBe("ready");
    expect(s.writeFile).not.toHaveBeenCalled();
  });
});
