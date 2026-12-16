import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BLOCKS_MARKER, blocksPython, parseBlocks, serializeBlocks, timestamp } from "@/coding/blocks-format";

describe("blocks-format", () => {
  it("round-trips the workspace JSON", () => {
    const json = '{"blocks":{"languageVersion":0,"blocks":[]}}';
    const text = serializeBlocks("print(1)", json, new Date(2026, 10, 20, 17, 5, 9));
    expect(text.startsWith("print(1)\n\n\n## 2026-11-20 17:05:09\n" + BLOCKS_MARKER)).toBe(true);
    expect(parseBlocks(text).workspaceJson).toBe(json);
  });

  it("uses the last marker when the text contains it twice", () => {
    const text = `x\n${BLOCKS_MARKER}{"a":1}\n${BLOCKS_MARKER}{"b":2}`;
    expect(parseBlocks(text).workspaceJson).toBe('{"b":2}');
  });

  it("accepts a bare workspace JSON file", () => {
    const json = '{"blocks":{"languageVersion":0,"blocks":[]}}';
    expect(parseBlocks(json).workspaceJson).toBe(json);
  });

  it("returns null for plain Python", () => {
    expect(parseBlocks("print('hi')\n").workspaceJson).toBeNull();
  });

  it("formats the timestamp in local time", () => {
    expect(timestamp(new Date(2026, 10, 20, 17, 5, 9))).toBe("2026-11-20 17:05:09");
  });

  it("parses a file saved by the official IDE", () => {
    const text = readFileSync(path.join(__dirname, "fixtures/gamepad_example.blocks"), "utf8");
    const json = parseBlocks(text).workspaceJson;
    expect(json).not.toBeNull();
    expect(JSON.parse(json!).blocks).toBeDefined();
  });

  it("blocksPython returns the Python part of a .blocks file (#159)", () => {
    expect(blocksPython(serializeBlocks("print(1)\n", "{}"))).toBe("print(1)\n");
    expect(blocksPython("print(2)\n")).toBe("print(2)\n"); // plain Python is returned as is
    expect(blocksPython('{"blocks":{"languageVersion":0}}')).toBe(""); // bare JSON has no Python
  });
});
