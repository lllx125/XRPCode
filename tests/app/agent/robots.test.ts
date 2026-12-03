import { describe, expect, it } from "vitest";
import type { RobotSummary } from "@xrpcode/core";
import { resolveRobot, ToolError } from "../../../app/src/agent/robots";

/** A summary of a robot; `connected` adds a live connection. */
function robot(id: string, name: string, connected = true): RobotSummary {
  return {
    id,
    shortId: id.slice(-5),
    name,
    model: "XRP",
    transports: {},
    best: null,
    connection: connected ? { transport: "usb", pinned: false, state: "connected" } : null,
    running: false,
    lastSeen: 1,
  };
}

const A = robot("00000000000a1b2c", "alice");
const B = robot("00000000000d3e4f", "bob");
const mgr = (...r: RobotSummary[]) => ({ summaries: () => r });

describe("resolveRobot", () => {
  it("picks the only connected robot when no argument is given", () => {
    expect(resolveRobot(mgr(A, robot("00000000000ffff1", "off", false)))).toBe(A.id);
  });

  it("lists the candidates when several are connected", () => {
    expect(() => resolveRobot(mgr(A, B))).toThrow(/alice-.*bob-/s);
    expect(() => resolveRobot(mgr(A, B))).toThrow(ToolError);
  });

  it("finds a robot by id, slug and bare name", () => {
    expect(resolveRobot(mgr(A, B), A.id!)).toBe(A.id);
    expect(resolveRobot(mgr(A, B), "bob-d3e4f")).toBe(B.id);
    expect(resolveRobot(mgr(A, B), "alice")).toBe(A.id);
  });

  it("rejects ambiguous and unknown names", () => {
    const twin = robot("00000000000a9999", "alice");
    expect(() => resolveRobot(mgr(A, twin), "alice")).toThrow(/several/);
    expect(() => resolveRobot(mgr(A), "nobody")).toThrow(/No robot matches/);
  });
});
