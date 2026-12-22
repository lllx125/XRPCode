import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyTwinChanges, emptyTwin, isConnectorId } from "@xrpcode/core";

describe("applyTwinChanges (#188)", () => {
  it("adds motors in free slots and moves one without losing its other fields", () => {
    const one = applyTwinChanges(emptyTwin(), {
      motors: [
        { type: "n20", port: "motor_3", label: "Lift" },
        { type: "xrp-motor", port: undefined },
      ],
    });
    expect(one.motors).toMatchObject([
      { id: "m1", type: "n20", port: "motor_3", label: "Lift" },
      { id: "m2", type: "xrp-motor", port: null, label: "Motor 2" },
    ]);
    expect(one.motors[0].position).not.toEqual(one.motors[1].position);
    const two = applyTwinChanges(one, { motors: [{ id: "m1", position: [1, 2, 3], label: undefined }] });
    expect(two.motors[0]).toMatchObject({ port: "motor_3", label: "Lift", position: [1, 2, 3] });
    expect(one.motors[0].position).not.toEqual([1, 2, 3]);
  });

  it("frees a port before it is used again", () => {
    const twin = applyTwinChanges(emptyTwin(), { motors: [{ type: "n20", port: "motor_l" }] });
    const next = applyTwinChanges(twin, { remove_motors: ["m1"], motors: [{ type: "xrp-motor", port: "motor_l" }] });
    expect(next.motors).toHaveLength(1);
    expect(next.motors[0].type).toBe("xrp-motor");
  });

  it("sets and clears notes, keeping a note's link and place", () => {
    const twin = applyTwinChanges(emptyTwin(), { notes: [{ connector: "servo_1", text: "Claw", link: "/docs/x", position: [0, 1, 0] }] });
    const next = applyTwinChanges(twin, { notes: [{ connector: "servo_1", text: "Arm" }] });
    expect(next.notes.servo_1).toEqual({ text: "Arm", link: "/docs/x", position: [0, 1, 0] });
    expect(applyTwinChanges(next, { clear_notes: ["servo_1"] }).notes).toEqual({});
  });

  it("explains what is wrong", () => {
    const apply = (c: Parameters<typeof applyTwinChanges>[1]) => () => applyTwinChanges(emptyTwin(), c);
    expect(apply({ motors: [{ port: "motor_l" }] })).toThrow(/needs a type/);
    expect(apply({ motors: [{ id: "m9" }] })).toThrow(/no motor "m9"/);
    expect(apply({ remove_motors: ["m9"] })).toThrow(/no motor "m9"/);
    expect(apply({ notes: [{ connector: "motor_9", text: "" }] })).toThrow(/Unknown connector/);
    expect(apply({ notes: [{ connector: "line", text: "x".repeat(501) }] })).toThrow(/500/);
    expect(apply({ chassis: "custom" })).toThrow(/without a model/);
    expect(apply({ motors: [{ type: "n20", port: "motor_l" }, { type: "n20", port: "motor_l" }] })).toThrow(/Two motors/);
  });

  it("knows every connector of the board map", () => {
    const map = JSON.parse(readFileSync("web/public/models/xrp/board-map.json", "utf8")) as { boards: Record<string, { connectors: { id: string }[] }> };
    const ids = Object.values(map.boards).flatMap((b) => b.connectors.map((c) => c.id));
    expect(ids.filter((id) => !isConnectorId(id))).toEqual([]);
  });
});
