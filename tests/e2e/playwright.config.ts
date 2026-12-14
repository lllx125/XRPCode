// Playwright config for the browser tests (specs/coding-panel.md -> tests/e2e/coding-editor.spec.ts).
// Chromium only; the web server is the production build served by tests/e2e/serve-static.mjs.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PORT = 4173;

export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  timeout: 150_000,
  expect: { timeout: 30_000 },
  workers: 1,
  reporter: "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    ...devices["Desktop Chrome"],
    // Monaco / Pyright need a desktop-sized viewport (phones get a pointer to Control).
    viewport: { width: 1280, height: 800 },
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  webServer: [
    {
      // Build the site (vendored files are fetched/reused by the web package's own scripts), then serve it.
      command: `pnpm --filter ./web build && node tests/e2e/serve-static.mjs ${PORT}`,
      cwd: root,
      url: `http://localhost:${PORT}`,
      reuseExistingServer: true,
      timeout: 600_000,
    },
    {
      // The fake robot origin of robot-page-code.spec.ts (issue #87): the bootstrap page, /xrp/status
      // and the /xrp/console WebSocket, backed by FakeRobot. Needs no build.
      command: "node tests/e2e/serve-fake-robot.mjs 4174",
      cwd: root,
      url: "http://127.0.0.1:4174/xrp/status",
      reuseExistingServer: true,
      timeout: 60_000,
    },
  ],
});
