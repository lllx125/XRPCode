import { defineConfig } from "vitest/config";

// Root Vitest config: one project per package (see specs/site.md → "Workspace skeleton").
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "core",
          include: ["tests/core/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        root: "./web",
        test: {
          name: "web",
          include: ["../tests/web/**/*.test.ts", "../tests/web/**/*.test.tsx"],
          environment: "node",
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
        },
      },
      {
        test: {
          name: "hardware",
          include: ["tests/hardware/**/*.test.ts"],
          environment: "node",
        },
      },
    ],
  },
});
