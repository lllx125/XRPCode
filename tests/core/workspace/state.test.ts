import { describe, expect, it } from "vitest";
import { syncState } from "../../../core/src/workspace/types";

describe("syncState", () => {
  // Hash stand-ins: A, B, C are distinct contents.
  const cases: [string, string | null, string | null | undefined, string | null, string][] = [
    // name, local, robot, base, expected
    ["robot not scanned yet", "A", undefined, "A", "unknown"],
    ["robot not scanned, no local", null, undefined, null, "unknown"],
    ["same content, same base", "A", "A", "A", "synced"],
    ["same content, different base", "B", "B", "A", "synced"],
    ["same content, no base", "A", "A", null, "synced"],
    ["local edited", "B", "A", "A", "local_changed"],
    ["robot edited", "A", "B", "A", "robot_changed"],
    ["both edited differently", "B", "C", "A", "conflict"],
    ["differ with no base", "A", "B", null, "conflict"],
    ["local only", "A", null, null, "local_only"],
    ["local only, was synced (robot deleted)", "A", null, "A", "local_only"],
    ["robot only", null, "A", null, "robot_only"],
    ["robot only, was synced (local deleted)", null, "A", "A", "robot_only"],
    ["missing on both", null, null, "A", "synced"],
  ];

  it.each(cases)("%s", (_name, local, robot, base, expected) => {
    expect(syncState(local, robot, base)).toBe(expected);
  });
});
