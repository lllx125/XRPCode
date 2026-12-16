// Browser test for the Coding panel (specs/coding-panel.md -> tests/e2e/coding-editor.spec.ts).
// Runs against the production build (see playwright.config.ts) with the connection mocked by a
// fake Web Serial port wired to `FakeRobot` (tests/e2e/fake-serial.ts, bundled with esbuild and
// injected before the page loads). Proves Monaco/Pyright and Blockly work in our Vite build.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
// FakeRobot id "0000000000000000" -> short id 00000 -> slug `xrp-00000`.
const CODE_URL = "/robot/xrp-00000/code";

let fakeSerialScript = "";
test.beforeAll(async () => {
  const out = await build({
    entryPoints: [path.join(here, "fake-serial.ts")],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
  });
  fakeSerialScript = out.outputFiles[0].text;
});

/** Opens the code page with the fake robot attached (a granted USB port). */
async function openCodePage(page: Page) {
  await page.addInitScript({ content: fakeSerialScript });
  await page.goto(CODE_URL);
  // The fake port is already granted, so the site identifies it on load (#85) and the
  // robot page shows `xrp-00000` as a known, disconnected robot. The "Not connected -
  // Connect" banner exists only for the first moments until then (it is removed once the
  // slug matches), so it must not be clicked. Connect from the Connection tab instead:
  // its **USB** button opens the granted port without a chooser (specs/connection.md).
  await expect(page.getByText("disconnected", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Connection", exact: true }).click();
  await page.getByRole("button", { name: "USB", exact: true }).click();
  // Dismiss the dialogs that follow a first connection, in whatever order they
  // appear: the rename prompt ("Skip", the fake robot keeps its default name),
  // the Wi-Fi recommendation ("Not now") and, since the fake robot has no
  // XRPLib, the library update prompt ("Later"). Once none is open, go back to Code.
  // The Code page is ready once its Run button shows (there is no File menu since #159).
  const file = page.getByRole("button", { name: "Run", exact: true });
  const dismiss = ["Skip", "Not now", "Later"].map((name) => page.getByRole("button", { name, exact: true }));
  const codeTab = page.getByRole("link", { name: "Code", exact: true });
  const deadline = Date.now() + 60_000;
  while (!(await file.isVisible())) {
    if (Date.now() > deadline) throw new Error("the code page never became ready after connecting");
    for (const button of dismiss) {
      if (await button.isVisible()) await button.click();
    }
    if (!(await page.getByRole("dialog").isVisible()) && (await page.getByRole("button", { name: "Disconnect" }).isVisible())) {
      await codeTab.click();
    }
    await page.waitForTimeout(250);
  }
  await expect(file).toBeVisible();
}

/** Right-click the file tree's empty area > New File… (#159), then creates `name` of the given type. */
async function createFile(page: Page, name: string, type: "python" | "blocks") {
  // Click near the bottom of the tree, below the last row (= the root folder).
  const tree = page.getByRole("tree");
  const box = (await tree.boundingBox())!;
  await tree.click({ button: "right", position: { x: 20, y: box.height - 8 } });
  await page.getByRole("menuitem", { name: /^New File/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").first().fill(name);
  await dialog.getByRole("combobox").first().selectOption(type);
  await dialog.getByRole("button", { name: "Create" }).click();
}

test("the code page shows the connect hint without a robot", async ({ page }) => {
  await page.goto(CODE_URL);
  await expect(page.getByText("Connect to see the robot's files.")).toBeVisible();
});

test("phones get a pointer to the Control page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(CODE_URL);
  await expect(page.getByRole("link", { name: "Open Control" })).toBeVisible();
});

test("Python tab: Pyright completes XRPLib and flags a type error", async ({ page }) => {
  await openCodePage(page);
  await createFile(page, "e2e", "python");

  const editor = page.locator(".monaco-editor").first();
  await expect(editor).toBeVisible({ timeout: 60_000 });
  await editor.click();
  await page.keyboard.type("from XRPLib.differential_drive import DifferentialDrive\nDifferentialDrive.");
  // Pyright needs a while to load the stdlib / XRPLib stubs; ask for completions until it answers.
  await expect(async () => {
    await page.keyboard.press("Control+Space");
    await expect(page.locator(".suggest-widget")).toContainText("get_default_differential_drive", { timeout: 3_000 });
  }).toPass({ timeout: 75_000 });
  await page.keyboard.press("Escape");

  await page.keyboard.type('\nx: int = "a"');
  await expect(page.locator(".monaco-editor .squiggly-error").first()).toBeVisible({ timeout: 30_000 });
});

test("Blockly tab renders the toolbox with the Drive Train category", async ({ page }) => {
  await openCodePage(page);
  await createFile(page, "e2eblocks", "blocks");
  // XRPWeb names the category "DriveTrain" (the spec writes "Drive Train").
  await expect(page.locator(".blocklyToolboxCategory", { hasText: /Drive ?Train/ })).toBeVisible({ timeout: 60_000 });

  // #125: an empty file opens at the font-size scale (14 -> 1), and the trashcan is drawn small.
  const scale = await page.evaluate(() => (window as any).Blockly.getMainWorkspace().scale);
  expect(scale).toBeLessThanOrEqual(1);
  // The group's own box includes the whole unclipped sprite; the lid's clip rect is the visible width.
  const trash = await page.locator(".blocklyTrash clipPath rect").last().boundingBox();
  expect(trash!.width).toBeLessThanOrEqual(36);
  expect(trash!.width).toBeGreaterThan(20);
  await page.screenshot({ path: process.env.BLOCKLY_SHOT ?? "test-results/blockly-tab.png" });
});
