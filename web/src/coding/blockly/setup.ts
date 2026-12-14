// Loads XRPWeb's Blockly build once and exposes the helpers the editor needs
// (specs/coding-panel.md -> "blockly/setup.ts").
import i18n from "@/site/i18n";
import { serializeBlocks } from "../blocks-format";

let loading: Promise<LoadedBlockly> | null = null;

export interface LoadedBlockly {
  Blockly: typeof import("blockly/core");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  pythonGenerator: any;
  /** Localized toolbox JSON at the time of the call (see `currentToolbox`). */
  toolbox: unknown;
}

/** The localized toolbox, re-read after the plugin manager changed it. */
export async function currentToolbox(): Promise<unknown> {
  const { getLocalizedToolboxJson } = await import("@/vendor/xrpweb/blockly/xrp_blockly_configs");
  return getLocalizedToolboxJson();
}

/** Imports (once) the vendored Blockly modules; sets `window.Blockly` / `window.BlocklyPython`. */
export function loadXrpBlockly(): Promise<LoadedBlockly> {
  loading ??= (async () => {
    const { Blockly, pythonGenerator } = await import("@/vendor/xrpweb/blockly/blockly-global");
    await import("blockly/blocks"); // stock blocks (logic, loops, math_number shadows, etc.; #125)
    await import("@/vendor/xrpweb/blockly/xrp_blockly_configs"); // registers the XRP blocks + generators
    const { registerFieldColour } = await import("@blockly/field-colour");
    registerFieldColour();
    const { applyBlocklyLocale } = await import("@/vendor/xrpweb/blockly/blockly-locales");
    applyBlocklyLocale(i18n.language);
    return { Blockly, pythonGenerator, toolbox: await currentToolbox() };
  })();
  return loading;
}

/** Test hook: forget the loaded modules. */
export function resetBlocklyLoader(): void {
  loading = null;
}

/** Generates the `.blocks` file text (Python + serialized workspace) for a workspace. */
export function blocklyToPython(
  ws: import("blockly/core").Workspace,
  b: Pick<LoadedBlockly, "Blockly" | "pythonGenerator">,
): string {
  // MicroPython has no `numbers` module (XRPWeb workaround).
  const python = (b.pythonGenerator.workspaceToCode(ws) as string).replace("from numbers import Number\n", "Number = int\n");
  return serializeBlocks(python, JSON.stringify(b.Blockly.serialization.workspaces.save(ws)));
}

/** Python only (View Python / Convert to Python): the `.blocks` text before the timestamp comment. */
export function pythonOnly(blocksText: string): string {
  const i = blocksText.indexOf("\n\n\n## ");
  return i === -1 ? blocksText : blocksText.slice(0, i) + "\n";
}

// Blockly themes copied from XRPWeb `blockly.tsx`.
export const MODERN_THEME = "modern";
export const DARK_THEME = "dark";

/** Creates the two themes (needs the loaded Blockly); copied from XRPWeb `blockly.tsx`. */
export function createThemes(Blockly: typeof import("blockly/core")) {
const dark = Blockly.Theme.defineTheme('dark', {
    base: Blockly.Themes.Classic,
    componentStyles: {
        workspaceBackgroundColour: '#1e1e1e',
        toolboxBackgroundColour: '#444',
        toolboxForegroundColour: '#ddd',
        flyoutBackgroundColour: '#444',
        flyoutForegroundColour: '#ddd',
        flyoutOpacity: 1,
        scrollbarColour: '#797979',
        insertionMarkerColour: '#fff',
        insertionMarkerOpacity: 0.3,
        scrollbarOpacity: 0.4,
        cursorColour: '#d0d0d0',
    },
    name: 'dark',
});

const modern = Blockly.Theme.defineTheme('modern', {
    base: Blockly.Themes.Classic,
    blockStyles: {
        colour_blocks: {
            colourPrimary: '#a5745b',
            colourSecondary: '#dbc7bd',
            colourTertiary: '#845d49',
        },
        list_blocks: {
            colourPrimary: '#745ba5',
            colourSecondary: '#c7bddb',
            colourTertiary: '#5d4984',
        },
        logic_blocks: {
            colourPrimary: '#5b80a5',
            colourSecondary: '#bdccdb',
            colourTertiary: '#496684',
        },
        loop_blocks: {
            colourPrimary: '#5ba55b',
            colourSecondary: '#bddbbd',
            colourTertiary: '#498449',
        },
        math_blocks: {
            colourPrimary: '#5b67a5',
            colourSecondary: '#bdc2db',
            colourTertiary: '#495284',
        },
        procedure_blocks: {
            colourPrimary: '#995ba5',
            colourSecondary: '#d6bddb',
            colourTertiary: '#7a4984',
        },
        text_blocks: {
            colourPrimary: '#5ba58c',
            colourSecondary: '#bddbd1',
            colourTertiary: '#498470',
        },
        variable_blocks: {
            colourPrimary: '#a55b99',
            colourSecondary: '#dbbdd6',
            colourTertiary: '#84497a',
        },
        variable_dynamic_blocks: {
            colourPrimary: '#a55b99',
            colourSecondary: '#dbbdd6',
            colourTertiary: '#84497a',
        },
        hat_blocks: {
            colourPrimary: '#a55b99',
            colourSecondary: '#dbbdd6',
            colourTertiary: '#84497a',
            hat: 'cap',
        },
    },
    categoryStyles: {
        colour_category: {
            colour: '#a5745b',
        },
        list_category: {
            colour: '#745ba5',
        },
        logic_category: {
            colour: '#5b80a5',
        },
        loop_category: {
            colour: '#5ba55b',
        },
        math_category: {
            colour: '#5b67a5',
        },
        procedure_category: {
            colour: '#995ba5',
        },
        text_category: {
            colour: '#5ba58c',
        },
        variable_category: {
            colour: '#a55b99',
        },
        variable_dynamic_category: {
            colour: '#a55b99',
        },
    },
    componentStyles: {},
    fontStyle: {},
    name: 'modern',
});
  return { modern, dark };
}
