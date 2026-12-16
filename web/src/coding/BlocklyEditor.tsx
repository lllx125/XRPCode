// Blockly editor for `.blocks` files (specs/coding-panel.md -> "BlocklyEditor.tsx");
// a port of XRPWeb `blockly.tsx`. XRPWeb uses `react-blockly`, a thin wrapper around
// `Blockly.inject` whose peer dependency stops at React 18, so we call `inject` directly.
import { useEffect, useRef, useState } from "react";
import type { WorkspaceSvg } from "blockly/core";
import i18n from "@/site/i18n";
import { useTheme } from "@/site/theme";
import { parseBlocks } from "./blocks-format";
import { blocklyToPython, createThemes, currentToolbox, loadXrpBlockly, type LoadedBlockly } from "./blockly/setup";
import { onToolboxChanged } from "./blockly/plugins";
import { xrpwebAssetUrl } from "./xrpweb-url";

export interface BlocklyEditorProps {
  /** Absolute path; also the key under which the viewport is remembered. */
  path: string;
  /** File text (`.blocks` format: Python, then the serialized workspace). */
  text: string;
  /** Called (debounced) with the regenerated `.blocks` text after an edit. */
  onChange: (text: string) => void;
  /** Editor font size; Blockly zoom is `fontSize / 14`. */
  fontSize: number;
  /** Identifies the robot, so two robots with the same path keep separate viewports. */
  robotKey?: string;
}

/** Delay between the last workspace change and `onChange`. */
export const CHANGE_DEBOUNCE_MS = 300;
/** Font size that corresponds to Blockly's scale 1. */
const BASE_FONT_SIZE = 14;

interface Viewport {
  scrollX: number;
  scrollY: number;
  scale: number;
}
/** Viewport (scroll, scale) per open file, kept across tab switches (XRPWeb `captureViewport`). */
const viewports = new Map<string, Viewport>();
export const clearViewports = () => viewports.clear();

/** Loads the serialized workspace of `text` without firing change events. */
function loadText(b: LoadedBlockly, ws: WorkspaceSvg, text: string): void {
  const json = parseBlocks(text).workspaceJson;
  b.Blockly.Events.disable();
  try {
    ws.clear();
    if (json) b.Blockly.serialization.workspaces.load(JSON.parse(json), ws);
  } finally {
    b.Blockly.Events.enable();
  }
}

export function BlocklyEditor({ path, text, onChange, fontSize, robotKey = "" }: BlocklyEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const { resolved } = useTheme();
  const [loaded, setLoaded] = useState<LoadedBlockly | null>(null);
  const wsRef = useRef<WorkspaceSvg | null>(null);
  const themesRef = useRef<ReturnType<typeof createThemes> | null>(null);
  // Latest props for the long-lived listeners below.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  /** The text this editor last produced; a different incoming `text` means an external reload. */
  const lastText = useRef(text);
  const viewportKey = `${robotKey}:${path}`;

  useEffect(() => {
    let cancelled = false;
    void loadXrpBlockly().then((b) => !cancelled && setLoaded(b));
    return () => {
      cancelled = true;
    };
  }, []);

  // Create the workspace once Blockly is loaded; dispose it on unmount / file change.
  useEffect(() => {
    if (!loaded || !host.current) return;
    const { Blockly } = loaded;
    const themes = (themesRef.current ??= createThemes(Blockly));
    const startScale = fontSize / BASE_FONT_SIZE;
    const ws = Blockly.inject(host.current, {
      toolbox: loaded.toolbox as never,
      media: xrpwebAssetUrl("blockly-media/"),
      move: { scrollbars: { horizontal: true, vertical: true }, drag: true, wheel: true },
      zoom: { controls: true, wheel: false, startScale, maxScale: 3, minScale: 0.1, scaleSpeed: 1.2, pinch: false },
      trashcan: true,
      grid: { spacing: 20, length: 1, colour: resolved === "dark" ? "#3a3a3a" : "#ccc", snap: true },
      theme: resolved === "dark" ? themes.dark : themes.modern,
    }) as WorkspaceSvg;
    wsRef.current = ws;
    loadText(loaded, ws, text);
    lastText.current = text;

    // First open: fit and center; reopened tab: restore the remembered viewport.
    const saved = viewports.get(viewportKey);
    requestAnimationFrame(() => {
      if (saved) {
        Blockly.svgResize(ws);
        ws.setScale(saved.scale);
        ws.scroll(saved.scrollX, saved.scrollY);
      } else {
        Blockly.svgResize(ws);
        // Fit only when there is something to fit, and never zoom in past the font-size
        // scale (an empty workspace would otherwise open at maxScale).
        if (ws.getTopBlocks(false).length > 0) ws.zoomToFit();
        if (ws.scale > startScale) ws.setScale(startScale);
        ws.scrollCenter();
      }
    });

    let timer: ReturnType<typeof setTimeout> | undefined;
    ws.addChangeListener((event: { type: string; isUiEvent?: boolean }) => {
      // Remember the viewport, but not while the container is hidden (0x0).
      if (event.type === Blockly.Events.VIEWPORT_CHANGE) {
        if (host.current && host.current.clientWidth > 0) {
          viewports.set(viewportKey, { scrollX: ws.scrollX, scrollY: ws.scrollY, scale: ws.scale });
        }
        return;
      }
      if (event.isUiEvent || event.type === Blockly.Events.FINISHED_LOADING) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        try {
          const code = blocklyToPython(ws, loaded);
          lastText.current = code;
          onChangeRef.current(code);
        } catch (e) {
          console.warn("Failed to serialize Blockly workspace:", e);
        }
      }, CHANGE_DEBOUNCE_MS);
    });

    // Fit the workspace to its container when that is resized.
    const observer = new ResizeObserver(() => Blockly.svgResize(ws));
    observer.observe(host.current);

    // Plugin toolbox changes and language changes refresh the open editor.
    const offToolbox = onToolboxChanged(() => void currentToolbox().then((t) => ws.updateToolbox(t as never)));
    const onLang = async (lang: string) => {
      const { applyBlocklyLocale, refreshBlocklyWorkspace } = await import("@/vendor/xrpweb/blockly/blockly-locales");
      applyBlocklyLocale(lang);
      refreshBlocklyWorkspace(ws);
      ws.updateToolbox((await currentToolbox()) as never);
    };
    i18n.on("languageChanged", onLang);

    return () => {
      clearTimeout(timer);
      observer.disconnect();
      offToolbox();
      i18n.off("languageChanged", onLang);
      wsRef.current = null;
      ws.dispose();
    };
    // `text`, `fontSize` and `resolved` are applied by the effects below, not by re-injecting.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, viewportKey]);

  // External text change (reload from robot, conflict resolution): reload the workspace.
  useEffect(() => {
    const ws = wsRef.current;
    if (!loaded || !ws || text === lastText.current) return;
    lastText.current = text;
    loadText(loaded, ws, text);
  }, [text, loaded]);

  useEffect(() => {
    const ws = wsRef.current;
    if (ws && themesRef.current) ws.setTheme(resolved === "dark" ? themesRef.current.dark : themesRef.current.modern);
  }, [resolved, loaded]);

  useEffect(() => {
    wsRef.current?.setScale(fontSize / BASE_FONT_SIZE);
  }, [fontSize, loaded]);

  return <div ref={host} className="xrp-blockly h-full w-full" data-testid="blockly-editor" />;
}

export default BlocklyEditor;
