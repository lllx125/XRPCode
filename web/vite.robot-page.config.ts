import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const { version } = JSON.parse(readFileSync(path.join(here, "package.json"), "utf8"));

// Second build: the robot-page bundle that robots serve to phones over Wi-Fi.
// Output goes to public/ so `react-router build` copies it into build/client.
// The `v1` folder changes only when `robotPageVersion` changes in XRP local.
export default defineConfig({
  plugins: [tailwindcss()],
  resolve: { alias: { "@": path.join(here, "src") } },
  define: {
    // The library build does not replace process.env itself.
    "process.env.NODE_ENV": JSON.stringify("production"),
    "import.meta.env.VITE_SITE_VERSION": JSON.stringify(version),
  },
  publicDir: false,
  build: {
    lib: {
      entry: "src/robot-page/main.tsx",
      formats: ["es"],
      fileName: () => "robot-page.js",
      cssFileName: "robot-page",
    },
    minify: true,
    target: "es2020",
    outDir: "public/robot-page/v1",
    emptyOutDir: true,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
