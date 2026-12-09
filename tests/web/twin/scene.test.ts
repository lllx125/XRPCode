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
