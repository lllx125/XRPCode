// Vite settings shared by the two builds that bundle the Coding Panel: the site
// (`vite.config.ts`) and the robot-page bundle (`vite.robot-page.config.ts`, issue #87).
// See specs/site.md -> "Robot-page bundle".
import importMetaUrlPlugin from "@codingame/esbuild-import-meta-url-plugin";
import type { UserConfig } from "vite";

/**
 * Settings merged from XRPWeb's vite.config.ts (Open-STEM/XRPWeb, GPL-3.0) that the reused
 * Monaco / Pyright / Blockly code needs. Not copied: the Google proxy,
 * rollup-plugin-visualizer, the flexlayout/gridstack static copy, devPublicPrefixPlugin.
 *
 * Returned as a partial Vite config so each build spreads it into its own `defineConfig`.
 */
export function monacoViteSettings(): Pick<UserConfig, "worker" | "optimizeDeps" | "esbuild" | "define"> {
  return {
    // Web Workers (Monaco editor / TextMate workers) are emitted as ES modules.
    worker: { format: "es" },
    // Pre-bundle the two CommonJS-style TextMate packages; `@codingame` packages use
    // `new URL(..., import.meta.url)`, which the esbuild plugin rewrites during pre-bundling.
    optimizeDeps: {
      include: ["vscode-textmate", "vscode-oniguruma"],
      esbuildOptions: { plugins: [importMetaUrlPlugin] },
    },
    // The Monaco services use top-level await.
    esbuild: { supported: { "top-level-await": true } },
    // Some Monaco dependencies expect Node's `global`.
    define: { global: "globalThis" },
  };
}
