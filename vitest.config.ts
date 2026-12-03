import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { missingModules } from "./tests/web/missing-modules-plugin";

const root = path.dirname(fileURLToPath(import.meta.url));

// `@xrpcode/core` resolves to its TypeScript source in every project, so tests in
// tests/ (outside any package) can import and vi.mock it by package name.
const coreAlias = { "@xrpcode/core": path.join(root, "core/src/index.ts") };

// Root Vitest config: one project per package (see specs/site.md -> "Workspace skeleton").
export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias: coreAlias },
        test: {
          name: "core",
          include: ["tests/core/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        // Same aliases as web/vite.config.ts (inlined: that file also loads the
        // React Router / Tailwind plugins, which tests do not need).
        plugins: [missingModules(path.join(root, "web/src"), path.join(root, "core/src/index.ts"))],
        resolve: { alias: { ...coreAlias, "@": path.join(root, "web/src") } },
        // React 19 automatic JSX runtime (no `import React` in components).
        esbuild: { jsx: "automatic" },
        test: {
          name: "web",
          include: ["tests/web/**/*.test.ts", "tests/web/**/*.test.tsx"],
          environment: "jsdom",
          setupFiles: ["tests/web/setup.ts"],
          server: {
            deps: {
              external: [/@gltf-transform/, /meshoptimizer/, /fflate/, /fast-xml-parser/],
            },
          },
        },
      },
      {
        test: {
          name: "app",
          include: ["tests/app/**/*.test.ts"],
          environment: "node",
          // The real `electron` module only exists inside Electron.
        },
        resolve: {
          alias: { ...coreAlias, electron: path.join(root, "tests/app/electron-mock.ts") },
        },
      },
      {
        // Only run by `pnpm test:hardware` (needs a real XRP).
        resolve: { alias: coreAlias },
        test: {
          name: "hardware",
          include: ["tests/hardware/**/*.test.ts"],
          environment: "node",
        },
      },
    ],
  },
});
