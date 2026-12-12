// Default camera distance per canvas shape (specs/digital-twin.md -> "tests/web/twin/scene.test.ts").
import { describe, expect, it } from "vitest";
import { fitDistance } from "@/twin/Scene";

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
