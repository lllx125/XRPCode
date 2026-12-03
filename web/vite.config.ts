import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import importMetaUrlPlugin from "@codingame/esbuild-import-meta-url-plugin";
import fumadocsMdx from "fumadocs-mdx/vite";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import * as MdxConfig from "./source.config";
import { vercelDev } from "./vite-plugins/vercel-dev";

const here = path.dirname(fileURLToPath(import.meta.url));
const { version } = JSON.parse(readFileSync(path.join(here, "package.json"), "utf8"));

// Settings merged from XRPWeb's vite.config.ts (Open-STEM/XRPWeb, GPL-3.0) that the
// reused Monaco / Pyright / Blockly code needs. Not copied: the Google proxy,
// rollup-plugin-visualizer, the flexlayout/gridstack static copy, devPublicPrefixPlugin.
export default defineConfig(({ isSsrBuild }) => ({
  plugins: [fumadocsMdx(MdxConfig), tailwindcss(), reactRouter(), vercelDev()],
  resolve: { alias: { "@": path.join(here, "src") } },
  worker: { format: "es" },
  optimizeDeps: {
    include: ["vscode-textmate", "vscode-oniguruma"],
    esbuildOptions: { plugins: [importMetaUrlPlugin] },
  },
  esbuild: { supported: { "top-level-await": true } },
  define: {
    global: "globalThis",
    "import.meta.env.VITE_SITE_VERSION": JSON.stringify(version),
  },
  build: {
    rollupOptions: {
      output: {
        // Split heavy libraries so a page only loads what it uses.
        // Client build only: in the Node (prerender) build a manual chunk would hoist
        // modules that are only dynamically imported, running browser-only code in Node.
        manualChunks: isSsrBuild ? undefined : (id: string) => {
          if (
            id.includes("@codingame") ||
            id.includes("monaco-languageclient") ||
            id.includes("@typefox/pyright-browser") ||
            id.includes("monaco-editor") ||
            id.includes("vscode")
          ) {
            return "@monaco";
          }
          // Only the library itself: our web/src/coding/blockly/* and the vendored XRP
          // blocks must stay in their own lazily loaded chunks (the blocks need Blockly first).
          if (id.includes("node_modules/blockly") || id.includes("node_modules/@blockly")) return "blockly";
          if (id.includes("/three/")) return "three";
          if (id.includes("fumadocs")) return "fumadocs";
          return undefined;
        },
      },
    },
  },
}));
