import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { monacoViteSettings } from "./vite.monaco";

const here = path.dirname(fileURLToPath(import.meta.url));
const { version } = JSON.parse(readFileSync(path.join(here, "package.json"), "utf8"));

// Second build: the robot-page bundle that robots serve to phones over Wi-Fi.
// Output goes to public/ so `react-router build` copies it into build/client.
// The `v1` folder changes only when `robotPageVersion` changes in XRP local.
// Issue #87: the Coding Panel is a lazily imported part of the bundle, so the build is
// code-split: `robot-page.js` holds the shell, Control and Connection; Monaco, Pyright and
// Blockly go to `chunks/` (loaded relative to robot-page.js, cross-origin from the robot).
const monaco = monacoViteSettings();

export default defineConfig({
  plugins: [tailwindcss()],
  resolve: { alias: { "@": path.join(here, "src") } },
  worker: monaco.worker,
  optimizeDeps: monaco.optimizeDeps,
  esbuild: monaco.esbuild,
  define: {
    ...monaco.define,
    // The library build does not replace process.env itself.
    "process.env.NODE_ENV": JSON.stringify("production"),
    "import.meta.env.VITE_SITE_VERSION": JSON.stringify(version),
  },
  publicDir: false,
  // Asset URLs must be relative to the loading chunk (which is on the site origin): a root-absolute
  // `/assets/x.js` would resolve against the robot's origin, where the page is served.
  base: "./",
  build: {
    lib: {
      entry: "src/robot-page/main.tsx",
      formats: ["es"],
      fileName: () => "robot-page.js",
      cssFileName: "robot-page",
    },
    // Never inline assets as `data:` URLs: workers (e.g. Pyright's) must keep a real, same-for-CORS URL.
    assetsInlineLimit: 0,
    minify: true,
    target: "es2020",
    outDir: "public/robot-page/v1",
    emptyOutDir: true,
    // Chunks of lazily imported modules (CSS they import is emitted with them and injected on load).
    cssCodeSplit: true,
    rollupOptions: {
      output: {
        chunkFileNames: "chunks/[name]-[hash].js",
        // With `cssCodeSplit`, `lib.cssFileName` no longer applies, so the entry's stylesheet
        // (Rollup names it after the entry module, `main.css`) is renamed here: the robot's
        // bootstrap page links `robot-page.css`. Other assets keep hashed names under assets/.
        assetFileNames: (asset) =>
          asset.names.includes("main.css") ? "robot-page.css" : "assets/[name]-[hash][extname]",
      },
    },
  },
});
