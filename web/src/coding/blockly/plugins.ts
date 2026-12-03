// Block plugin manager (specs/coding-panel.md -> "blockly/plugins.ts"); a port of
// XRPWeb's `PluginMgr`. The logic is kept, the glue (robot access, events) is ours.
// The vendored Blockly modules are imported lazily so that importing this file
// does not pull Blockly into every page.
import type { RobotInfo, RobotSession } from "@xrpcode/core";
import { boardIdFor } from "@/robot-setup/board";
import { xrpwebAssetUrl } from "../xrpweb-url";

/** One entry of `/lib/plugins/plugins.json`. */
export interface PluginEntry {
  friendly_name: string;
  blocks_url: string;
  script_url: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ToolboxItem = Record<string, any>;

const loadConfigs = () => import("@/vendor/xrpweb/blockly/xrp_blockly_configs");

function findCategoryById(items: ToolboxItem[], id: string): ToolboxItem | undefined {
  return items.find((c) => c.kind === "CATEGORY" && c.categoryId === id);
}

// ---------------------------------------------------------------------------
// Plugin scripts
// ---------------------------------------------------------------------------

/** Scripts already imported (each URL is loaded once, shared by all managers). */
const loadedScripts = new Set<string>();

/**
 * Plugin scripts are ES modules importing `blockly/core` and `blockly/python`; XRPWeb's
 * import map for those names never resolves in a production build, so the two bare
 * imports are rewritten to the globals set by `blockly-global`, then the text is imported
 * from a blob URL.
 */
export function rewritePluginSource(source: string): string {
  return source
    .replace(/import\s*\*\s*as\s+Blockly\s+from\s*(['"`])blockly\/core\1\s*;?/g, "const Blockly = window.Blockly;")
    .replace(
      /import\s*\{\s*pythonGenerator\s*\}\s*from\s*(['"`])blockly\/python\1\s*;?/g,
      "const pythonGenerator = window.BlocklyPython;",
    );
}

export async function loadPluginScript(url: string): Promise<void> {
  const full = xrpwebAssetUrl(url);
  if (loadedScripts.has(full)) return;
  loadedScripts.add(full); // mark first: a failing script is not retried in a loop
  try {
    await import("@/vendor/xrpweb/blockly/blockly-global"); // sets window.Blockly / BlocklyPython
    const res = await fetch(full);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = new Blob([rewritePluginSource(await res.text())], { type: "text/javascript" });
    const blobUrl = URL.createObjectURL(blob);
    try {
      await import(/* @vite-ignore */ blobUrl);
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  } catch (error) {
    console.error(`Error loading plugin script ${full}:`, error);
  }
}

async function loadJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(xrpwebAssetUrl(url));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } catch (error) {
    console.error(`Error loading ${url}:`, error);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Toolbox-changed notifications (open Blockly editors refresh their toolbox)
// ---------------------------------------------------------------------------

const toolboxListeners = new Set<() => void>();

/** Subscribes to "the toolbox changed"; returns the unsubscribe function. */
export function onToolboxChanged(cb: () => void): () => void {
  toolboxListeners.add(cb);
  return () => toolboxListeners.delete(cb);
}

// ---------------------------------------------------------------------------
// Manager
// ---------------------------------------------------------------------------

export class PluginManager {
  private nonBetaApplied = false;
  private nanoApplied = false;
  private readonly appliedPlugins = new Set<string>();

  /** XRPWeb `pluginCheck`; returns whether the toolbox changed. */
  async check(session: RobotSession, info: RobotInfo): Promise<boolean> {
    let changed = false;
    const board = boardIdFor(info);
    if (board === "xrp-2350" && (await this.configNonBeta())) changed = true;
    if (board === "xrp-nano" && (await this.configNano())) changed = true;
    if (await this.loadPlugins(session)) changed = true;
    if (changed) toolboxListeners.forEach((cb) => cb());
    return changed;
  }

  /** Color LED block and 4 servos for the RP2350 board (XRPWeb `configNonBeta`). */
  private async configNonBeta(): Promise<boolean> {
    if (this.nonBetaApplied) return false;
    const { default: configs, BlocklyCategoryIds } = await loadConfigs();
    const contents = configs.ToolboxJson.contents as ToolboxItem[];
    const control = findCategoryById(contents, BlocklyCategoryIds.CONTROL_BOARD);
    if (!control) return false;
    if (control.contents.some((i: ToolboxItem) => i.kind === "BLOCK" && i.type === "xrp_color_LED")) {
      this.nonBetaApplied = true;
      return false;
    }
    const block = await loadJson<ToolboxItem>("plugins/2350/nonbeta_blocks.json");
    if (!block) return false;
    control.contents.push(block);
    await this.extendServoArrayForRP2350();
    await loadPluginScript("plugins/2350/nonbeta_blocks.js");
    this.nonBetaApplied = true;
    return true;
  }

  /** Redefines `xrp_servo_deg` with servos 1-4 (code copied from XRPWeb). */
  private async extendServoArrayForRP2350(): Promise<void> {
    const { Blockly } = await import("@/vendor/xrpweb/blockly/blockly-global");
    if (!Blockly.Blocks["xrp_servo_deg"]) return;
    Blockly.Blocks["xrp_servo_deg"] = {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Blockly block `this` (ported from XRPWeb)
      init: function (this: any) {
        this.appendDummyInput()
          .appendField(Blockly.Msg["XRP_SERVO"] ?? "Servo:")
          .appendField(
            new Blockly.FieldDropdown([
              ["1", "1"],
              ["2", "2"],
              ["3", "3"],
              ["4", "4"],
            ]),
            "SERVO",
          )
          .appendField(Blockly.Msg["XRP_DEG"] ?? "Deg:");
        this.appendValueInput("degrees").setCheck("Number");
        this.setInputsInline(true);
        this.setPreviousStatement(true, null);
        this.setNextStatement(true, null);
        this.setColour(300); // light purple
        this.setTooltip("");
        this.setHelpUrl("");
      },
    };
  }

  /** Middle reflectance sensor block of the NanoXRP (XRPWeb `configNanoXRP`). */
  private async configNano(): Promise<boolean> {
    if (this.nanoApplied) return false;
    const { default: configs, BlocklyCategoryIds } = await loadConfigs();
    const contents = configs.ToolboxJson.contents as ToolboxItem[];
    const sensors = findCategoryById(contents, BlocklyCategoryIds.SENSORS);
    const refl = sensors && findCategoryById(sensors.contents, BlocklyCategoryIds.REFLECTANCE);
    if (!refl) return false;
    if (refl.contents.some((b: ToolboxItem) => b.kind === "BLOCK" && b.type === "xrp_m_refl")) {
      this.nanoApplied = true;
      return false;
    }
    refl.contents.push({ kind: "BLOCK", type: "xrp_m_refl" });
    this.nanoApplied = true;
    return true;
  }

  /** Reads `/lib/plugins/plugins.json` and adds each new plugin's blocks (missing file: none). */
  private async loadPlugins(session: RobotSession): Promise<boolean> {
    let config: { plugins?: PluginEntry[] };
    try {
      config = JSON.parse(new TextDecoder().decode(await session.readFile("/lib/plugins/plugins.json")));
    } catch {
      return false; // no file (or unreadable): no plugins
    }
    const plugins = config.plugins ?? [];
    if (plugins.length === 0) return false;
    const { default: configs, BlocklyCategoryIds } = await loadConfigs();
    const contents = configs.ToolboxJson.contents as ToolboxItem[];
    this.ensureThirdParty(contents, BlocklyCategoryIds);
    const third = findCategoryById(contents, BlocklyCategoryIds.THIRD_PARTY)!;
    let changed = false;
    for (const plugin of plugins) {
      if (this.appliedPlugins.has(plugin.blocks_url)) continue;
      if (third.contents.some((c: ToolboxItem) => c.kind === "CATEGORY" && c.name === plugin.friendly_name)) {
        this.appliedPlugins.add(plugin.blocks_url);
        continue;
      }
      const blocks = await loadJson<ToolboxItem[]>(plugin.blocks_url);
      if (!blocks) continue;
      third.contents.push({ kind: "CATEGORY", name: plugin.friendly_name, colour: "#7b5ba5", contents: blocks });
      this.appliedPlugins.add(plugin.blocks_url);
      await loadPluginScript(plugin.script_url);
      changed = true;
    }
    return changed;
  }

  /** Adds the "3rd Party" category after Gamepad when it is missing. */
  private ensureThirdParty(contents: ToolboxItem[], ids: Record<string, string>): void {
    if (findCategoryById(contents, ids.THIRD_PARTY)) return;
    const category = { kind: "CATEGORY", categoryId: ids.THIRD_PARTY, name: "3rd Party", colour: "#5b80a5", contents: [] };
    const gamepad = contents.findIndex((c) => c.kind === "CATEGORY" && c.categoryId === ids.GAMEPAD);
    if (gamepad !== -1) {
      contents.splice(gamepad + 1, 0, category);
      return;
    }
    // No Gamepad category: before the last separator, else at the end.
    const lastSep = contents.map((c) => c.kind).lastIndexOf("SEP");
    if (lastSep !== -1) contents.splice(lastSep, 0, category);
    else contents.push(category);
  }
}

const managers = new WeakMap<RobotSession, PluginManager>();

/** One manager per robot session (it remembers what it already applied). */
export function pluginManagerFor(session: RobotSession): PluginManager {
  let m = managers.get(session);
  if (!m) managers.set(session, (m = new PluginManager()));
  return m;
}
