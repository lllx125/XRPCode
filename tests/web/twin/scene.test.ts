// Default camera distance per canvas shape (specs/digital-twin.md -> "tests/web/twin/scene.test.ts").
import { describe, expect, it } from "vitest";
import { fitDistance, viewCaptureCamera } from "@/twin/Scene";

describe("fitDistance", () => {
  it("keeps 0.5 m on wide canvases and backs off on portrait phones", () => {
    expect(fitDistance(1.6)).toBe(0.5);
    expect(fitDistance(1.2)).toBe(0.5);
    // A portrait phone (~0.45) needs the camera farther away to show the whole chassis.
    expect(fitDistance(0.45)).toBeGreaterThan(1.2);
  });

  it("never passes the 2 m zoom limit", () => {
    for (const aspect of [0.3, 0.2, 0.05]) expect(fitDistance(aspect)).toBeLessThanOrEqual(2);
  });
});

// The wire start follows the motor's placement (live while dragging, issue #44).
describe("wireStart", () => {
  it("rotates the connector offset, then translates it", async () => {
    const THREE = await import("three");
    const { wireStart } = await import("@/twin/Motors");
    const p = wireStart(new THREE.Vector3(0.01, 0, 0), [0.1, 0, 0], [0, Math.PI / 2, 0]);
    expect(p.x).toBeCloseTo(0.1, 9);
    expect(p.y).toBeCloseTo(0, 9);
    expect(p.z).toBeCloseTo(-0.01, 9);
  });
});

// Rotation snapping and the default place of a note's card (issue #101).
describe("snapAngle and defaultNotePosition", () => {
  it("snaps near multiples of 90 degrees only", async () => {
    const { snapAngle } = await import("@/twin/Motors");
    expect(snapAngle(Math.PI / 2 + 0.1)).toBe(Math.PI / 2);
    expect(snapAngle(-Math.PI + 0.05)).toBe(-Math.PI);
    expect(snapAngle(0.5)).toBe(0.5);
  });
  it("puts a new note just out from and above its port", async () => {
    const { defaultNotePosition } = await import("@/twin/NoteCards");
    const p = defaultNotePosition({ position: [0, 0, 0], direction: [1, 0, 0] });
    expect(p[0]).toBeCloseTo(0.03, 9);
    expect(p[1]).toBeCloseTo(0.04, 9);
    expect(p[2]).toBeCloseTo(0, 9);
  });
});

// Wires are cubic Beziers that leave the motor backwards and enter the port along its normal (issue #99).
describe("wireCurve", () => {
  it("puts the handles behind the motor and above the port", async () => {
    const THREE = await import("three");
    const { wireCurve } = await import("@/twin/Motors");
    const from = new THREE.Vector3(0.1, 0.03, 0);
    const to = new THREE.Vector3(0, 0.04, 0);
    const c = wireCurve(from, new THREE.Vector3(-1, 0, 0), to, new THREE.Vector3(0, 1, 0));
    const k = Math.max(0.015, 0.35 * from.distanceTo(to));
    expect(c.getPoint(0).distanceTo(from)).toBeCloseTo(0, 9);
    expect(c.getPoint(1).distanceTo(to)).toBeCloseTo(0, 9);
    expect(c.v1.distanceTo(new THREE.Vector3(0.1 - k, 0.03, 0))).toBeCloseTo(0, 9);
    expect(c.v2.distanceTo(new THREE.Vector3(0, 0.04 + k, 0))).toBeCloseTo(0, 9);
  });
});

// No-chassis and newly imported custom models start centered at the origin (issue #105).
describe("origin alignment (#105)", () => {
  it("prepareStandardScene centers the board at [0, 0, 0] and hides the chassis in 'none' mode", async () => {
    const THREE = await import("three");
    const { BOARD_VIEW, prepareStandardScene } = await import("@/twin/RobotModel");
    const scene = new THREE.Group();
    const frame = new THREE.Group();
    frame.name = "frame";
    const board = new THREE.Group();
    board.name = "board";
    board.position.set(0, 0.038, 0.037);
    board.rotation.set(0, Math.PI, 0);
    scene.add(frame, board);

    prepareStandardScene(scene, "none");
    expect(frame.visible).toBe(false);
    expect(board.visible).toBe(true);
    expect(board.position.toArray()).toEqual([0, 0, 0]);
    expect(board.rotation.y).toBeCloseTo(Math.PI, 9);
    expect(BOARD_VIEW.target).toEqual([0, 0, 0]);
  });

  it("alignTransform centers an off-origin custom model in x and z and sits it on y = 0", async () => {
    const THREE = await import("three");
    const { alignTransform } = await import("@/twin/ImportModelDialog");
    // Box from [100, 200, 10] to [300, 400, 50] in mm, Z-up, rotated 90 deg about Y.
    const bbox = { min: [100, 200, 10] as [number, number, number], max: [300, 400, 50] as [number, number, number] };
    const t = alignTransform(bbox, { unit: "mm", upAxis: "z", quarterTurns: 1, sitOnGround: true });
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(...t.position),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...t.rotation)),
      new THREE.Vector3(t.scale, t.scale, t.scale),
    );
    const out = new THREE.Box3();
    for (const x of [bbox.min[0], bbox.max[0]])
      for (const y of [bbox.min[1], bbox.max[1]])
        for (const z of [bbox.min[2], bbox.max[2]]) out.expandByPoint(new THREE.Vector3(x, y, z).applyMatrix4(m));
    const center = out.getCenter(new THREE.Vector3());
    expect(center.x).toBeCloseTo(0, 9);
    expect(center.z).toBeCloseTo(0, 9);
    expect(out.min.y).toBeCloseTo(0, 9);
  });
});

// "Set cover photo" captures a square copy of the user's camera (#115).
describe("viewCaptureCamera (#115)", () => {
  async function fakeCamera() {
    const THREE = await import("three");
    // A plain object: only `isPerspectiveCamera` identifies it (no `instanceof`, #100).
    return {
      isPerspectiveCamera: true,
      fov: 35,
      zoom: 2,
      near: 0.005,
      far: 20,
      position: new THREE.Vector3(1, 2, 3),
      quaternion: new THREE.Quaternion().setFromEuler(new THREE.Euler(0.1, 0.2, 0.3)),
    };
  }

  it("copies the view, is square, and keeps fov on wide viewports", async () => {
    const src = await fakeCamera();
    const cam = viewCaptureCamera(src, 1.6)!;
    expect(cam.aspect).toBe(1);
    expect(cam.fov).toBe(35);
    expect(cam.zoom).toBe(2);
    expect([cam.near, cam.far]).toEqual([0.005, 20]);
    expect(cam.position.toArray()).toEqual([1, 2, 3]);
    expect(cam.quaternion.equals(src.quaternion)).toBe(true);
  });

  it("narrows the vertical fov on tall viewports", async () => {
    const cam = viewCaptureCamera(await fakeCamera(), 0.5)!;
    const expected = (2 * Math.atan(Math.tan((17.5 * Math.PI) / 180) * 0.5) * 180) / Math.PI;
    expect(cam.fov).toBeCloseTo(expected, 9);
  });

  it("returns null for a non-perspective camera", async () => {
    const src = { ...(await fakeCamera()), isPerspectiveCamera: false };
    expect(viewCaptureCamera(src, 1)).toBeNull();
  });
});

// The wire leaves each motor type along its local wire direction (#137).
describe("wireDirection (#137)", () => {
  it("rotates the type's local wire direction by the motor rotation", async () => {
    const { wireDirection } = await import("@/twin/Motors");
    const a = wireDirection("xrp-motor", [0, Math.PI / 2, 0]);
    expect([a.x, a.y, a.z].map((v) => Math.round(v * 1e9) / 1e9 + 0)).toEqual([0, 0, 1]);
    const b = wireDirection("n20", [0, 0, 0]);
    expect(b.x).toBeCloseTo(-1, 9);
    expect(b.y).toBeCloseTo(0, 9);
    expect(b.z).toBeCloseTo(0, 9);
  });
});
