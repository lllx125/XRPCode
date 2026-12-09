// Tests for web/src/coding/blockly/setup.ts against the real vendored XRPWeb Blockly files
// (specs/coding-panel.md -> Tests). Needs `pnpm --filter ./web vendor` to have run.
import { readFileSync } from "node:fs";
import path from "node:path";
import "blockly/blocks"; // stock blocks (loops, logic, math), registered like the editor does
import { describe, expect, it } from "vitest";
import { currentToolbox, blocklyToPython, loadXrpBlockly } from "@/coding/blockly/setup";
import { parseBlocks } from "@/coding/blocks-format";
import i18n from "@/site/i18n";

const fixture = readFileSync(path.join(__dirname, "fixtures/gamepad_example.blocks"), "utf8");

/** Every `type` value found in a serialized Blockly workspace. */
function blockTypes(node: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(node)) node.forEach((n) => blockTypes(n, out));
  else if (node && typeof node === "object") {
    const o = node as Record<string, unknown>;
    if (typeof o.type === "string" && ("id" in o || "x" in o || "inputs" in o || "fields" in o)) out.add(o.type);
    Object.values(o).forEach((v) => blockTypes(v, out));
  }
  return out;
}

describe("blockly setup (jsdom, vendored files)", () => {
  it("registers every block type of the gamepad example and round-trips it through Python", async () => {
    const b = await loadXrpBlockly();
    const json = JSON.parse(parseBlocks(fixture).workspaceJson as string);
    const types = blockTypes(json.blocks);
    expect(types.size).toBeGreaterThan(0);
    for (const t of types) expect(b.Blockly.Blocks[t], `block type ${t}`).toBeDefined();

    const ws = new b.Blockly.Workspace();
    b.Blockly.serialization.workspaces.load(json, ws);
    const text = blocklyToPython(ws, b);
    expect(parseBlocks(text).workspaceJson).not.toBeNull();
    expect(text).toContain("XRPLib");
    expect(text).not.toContain("from numbers import Number");
    ws.dispose();
  });

  it("names the toolbox categories after i18n.language", async () => {
    const names = async (lng: string) => {
      await i18n.changeLanguage(lng);
      const tb = (await currentToolbox()) as { contents: { name?: string }[] };
      return tb.contents.map((c) => c.name).filter(Boolean);
    };
    const en = await names("en");
    const es = await names("es");
    expect(en.length).toBeGreaterThan(0);
    expect(es).toHaveLength(en.length);
    expect(es).not.toEqual(en);
    await i18n.changeLanguage("en");
  });
});
