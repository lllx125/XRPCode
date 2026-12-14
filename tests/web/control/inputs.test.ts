import { describe, expect, it } from "vitest";
import { encodeXpp, XPP_STANDARD_IDS } from "@xrpcode/core";
import { buildUpdate, INPUTS, inputIndex, NEUTRAL, xppId } from "../../../web/src/control/inputs";

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join(" ");

describe("inputs", () => {
  it("has the 18 official inputs with the standard XPP ids", () => {
    expect(INPUTS).toHaveLength(18);
    INPUTS.forEach((name, i) => expect(xppId(i)).toBe(XPP_STANDARD_IDS["$gamepad." + name.toLowerCase()]));
  });

  it("encodes a changed axis like XRPWeb getChangedBytes (X1 float)", () => {
    const cur = [...NEUTRAL];
    cur[0] = 0.5;
    const bytes = encodeXpp(buildUpdate(cur, NEUTRAL)!);
    // AA 55 | type 02 | len 07 | count 01, id 01, type 02 (float), float32 LE 0.5 | 55 AA
    expect(hex(bytes)).toBe("aa 55 02 07 01 01 02 00 00 00 3f 55 aa");
  });

  it("encodes a changed button as int32 0/1", () => {
    const cur = [...NEUTRAL];
    cur[inputIndex("BUTTON_A")] = 1;
    const bytes = encodeXpp(buildUpdate(cur, NEUTRAL)!);
    expect(hex(bytes)).toBe("aa 55 02 07 01 05 01 01 00 00 00 55 aa");
  });

  it("returns null when nothing changed and rounds triggers to on/off", () => {
    expect(buildUpdate(NEUTRAL, NEUTRAL)).toBeNull();
    const cur = [...NEUTRAL];
    cur[inputIndex("TRIGGER_L")] = 0.4; // rounds to 0: no change
    expect(buildUpdate(cur, NEUTRAL)).toBeNull();
  });

  it("documents the convention: screen up = -1, robot get_value negates so up = +1", () => {
    const cur = [...NEUTRAL];
    cur[inputIndex("Y1")] = -1;
    const msg = buildUpdate(cur, NEUTRAL)!;
    const sent = (msg as any).values[0].value;
    expect(-sent).toBe(1); // what the official Gamepad.get_value(Y1) returns on the robot
  });
});

import { buildNamedUpdate, isNamedInput, isValidNamedInput, namedVar, toXppValue } from "../../../web/src/control/inputs";

describe("named inputs (issue #97)", () => {
  it("validates names", () => {
    expect(isValidNamedInput("$lights")).toBe(true);
    expect(isValidNamedInput("$1bad")).toBe(false);
    expect(isValidNamedInput("lights")).toBe(false);
    expect(isNamedInput("$x")).toBe(true);
    expect(namedVar("$lights")).toBe("lights");
  });

  it("converts values to the declared variable type", () => {
    expect(toXppValue(3, 0.7)).toBe(true);
    expect(toXppValue(1, 2.6)).toBe(3);
    expect(toXppValue(2, 0.25)).toBe(0.25);
  });

  it("buildNamedUpdate sends changed named values with a def and skips names without one", () => {
    const defs = new Map([["lights", { id: 38, varType: 3 as const }]]);
    const cur = new Map([["lights", 1], ["ghost", 1]]);
    const first = buildNamedUpdate(cur, new Map(), defs);
    expect(first).toEqual([{ id: 38, type: 3, value: true }]);
    expect(buildNamedUpdate(cur, new Map([["lights", 1]]), defs)).toEqual([]);
  });
});
