// #155: the custom-model state and RobotModel must have stable identities, or the board
// layout effects call `onBoard` again and again (an endless render loop in DigitalTwin).
import { render, renderHook, waitFor } from "@testing-library/react";
import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import type { CurrentRobot } from "@/site/RobotContext";
import type { TwinModel } from "@/twin/twin-file";

// The canvas needs WebGL: stub R3F and drei (a stand-in standard model with a "board" node).
vi.mock("@react-three/fiber", () => ({ useThree: (sel: (s: any) => unknown) => sel({ invalidate() {} }) }));
vi.mock("@react-three/drei", () => {
  const scene = new THREE.Group();
  const board = new THREE.Group();
  board.name = "board";
  scene.add(board);
  return { useGLTF: () => ({ scene }), TransformControls: () => null };
});
vi.mock("meshoptimizer", () => ({ MeshoptDecoder: {} }));
vi.mock("@/site/asset-url", () => ({ siteAssetUrl: (u: string) => u }));
// A stable fake `useRobotModel` result per call, but a new object when `fileState` is replaced.
const fileState = vi.hoisted(() => ({ value: null as any }));
vi.mock("@/twin/robot-model-file", async (orig) => ({
  ...(await orig<typeof import("@/twin/robot-model-file")>()),
  useRobotModel: () => fileState.value,
}));
import { RobotModel, useCustomModel, type CustomModelState } from "@/twin/RobotModel";

/** A minimal valid GLB (empty glTF scene) so the real `loadGlb` parses it. */
function emptyGlb(): Uint8Array {
  const json = new TextEncoder().encode('{"asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[]}]}   '); // padded to 4 bytes
  const out = new Uint8Array(12 + 8 + json.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, 0x46546c67, true); // "glTF"
  v.setUint32(4, 2, true);
  v.setUint32(8, out.length, true);
  v.setUint32(12, json.length, true);
  v.setUint32(16, 0x4e4f534a, true); // "JSON"
  out.set(json, 20);
  return out;
}
const bytes = emptyGlb();
const retry = () => {};
const readyFile = () => ({ status: "ready", bytes, progress: 1, error: null, notice: null, saving: false, retry });
const robot = {} as CurrentRobot;
const model: TwinModel = {
  sha256: "ab",
  name: "m.glb",
  bytes: 3,
  transform: { scale: 1, rotation: [0, 0, 0], position: [0, 0, 0] },
  board: { position: [0, 0.06, 0], rotation: [0, 0, 0] },
};

describe("useCustomModel", () => {
  it("returns the same object across re-renders when nothing changed", async () => {
    fileState.value = readyFile();
    // A new `useRobotModel` result object each render, as the unmemoized hook did.
    const { result, rerender } = renderHook(() => useCustomModel(robot, model));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const first = result.current;
    fileState.value = readyFile();
    rerender();
    rerender();
    expect(result.current).toBe(first);
  });
});

describe("RobotModel", () => {
  it("calls onBoard a bounded number of times across re-renders with equal props", async () => {
    fileState.value = readyFile();
    const { result } = renderHook(() => useCustomModel(robot, model));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const scene = result.current.scene!;
    const onBoard = vi.fn();
    const props = (custom: CustomModelState) => ({
      chassis: "custom" as const,
      model,
      custom,
      boardSelected: false,
      onSelectBoard() {},
      onBoardChange() {},
      onBoard,
    });
    const view = render(<RobotModel {...props({ ...result.current })} />);
    // A fresh-but-equal `custom` object each time (same scene) must not re-run the layout.
    for (let i = 0; i < 5; i++) view.rerender(<RobotModel {...props({ ...result.current, scene })} />);
    expect(onBoard.mock.calls.length).toBeLessThanOrEqual(3);
    expect(onBoard).toHaveBeenCalledWith(expect.any(THREE.Object3D));
  });
});
