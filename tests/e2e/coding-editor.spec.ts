// Browser smoke test for the Coding panel (specs/coding-panel.md -> Tests). Needs a running
// site (`pnpm --filter web dev`, base URL in E2E_BASE_URL) and Playwright; it is not part of
// the vitest projects. Without a robot, only the panel shell is checked.
import { expect, test } from "@playwright/test";

const base = process.env.E2E_BASE_URL ?? "http://localhost:5173";

test("the code page shows the connect hint without a robot", async ({ page }) => {
  await page.goto(`${base}/xrp-1/code`);
  await expect(page.getByText("Connect to see the robot's files.")).toBeVisible();
});

test("phones get a pointer to the Control page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(`${base}/xrp-1/code`);
  await expect(page.getByRole("link", { name: "Open Control" })).toBeVisible();
});
