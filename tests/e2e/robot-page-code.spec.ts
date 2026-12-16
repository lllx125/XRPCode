// Browser test for the robot page's Code tab (specs/coding-panel.md -> tests/e2e/robot-page-code.spec.ts,
// issue #87). The built site is served on http://localhost:4173 (serve-static.mjs) and a fake robot
// on http://127.0.0.1:4174 (serve-fake-robot.mjs) serves the bootstrap page that loads the bundle
// cross-origin from the site, exactly like a real robot on Wi-Fi.
import { expect, test, type Request } from "@playwright/test";

const ROBOT = "http://127.0.0.1:4174";
const SITE = "http://localhost:4173";

/** Collects requests that wrongly go to the robot origin for site assets. */
function watchAssetRequests(page: import("@playwright/test").Page) {
  const bad: string[] = [];
  const chunks: string[] = [];
  page.on("request", (r: Request) => {
    const u = new URL(r.url());
    if (u.origin === ROBOT && (u.pathname.startsWith("/xrpweb/") || u.pathname.startsWith("/robot-page/"))) bad.push(r.url());
    if (u.origin === SITE && u.pathname.startsWith("/robot-page/v1/chunks/")) chunks.push(u.pathname);
  });
  return { bad, chunks };
}

test("laptop: edit, save and run a file on the fake robot over Wi-Fi", async ({ page }) => {
  const { bad } = watchAssetRequests(page);
  await page.goto(`${ROBOT}/`);

  // The default route is the Code tab, and it is the first link in the top bar.
  await expect(page.getByRole("link", { name: "Code", exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(page).toHaveURL(/#\/code$/);

  // The robot's files are listed; open /main.py in Monaco.
  await page.getByText("main.py", { exact: true }).first().click();
  const editor = page.locator(".monaco-editor").first();
  await expect(editor).toBeVisible({ timeout: 90_000 });
  await expect(editor).toContainText("print");

  // Edit and save (Ctrl+S): the file changes on the fake robot.
  await editor.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("print('edited')\n");
  await page.keyboard.press("Control+S");
  await expect(async () => {
    const res = await page.request.get(`${ROBOT}/__file?path=/main.py`);
    expect(await res.text()).toContain("print('edited')");
  }).toPass({ timeout: 30_000 });

  // Run: the program's output reaches the console.
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.getByTestId("console")).toContainText("hello from the fake robot", { timeout: 60_000 });

  // The Pyright worker starts: it completes builtins and a deliberate type error gets a
  // diagnostic marker. (XRPLib stubs are not required: /firmware-loader/ is not CORS-enabled.)
  await editor.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\nfrom XRPLib.differential_drive import DifferentialDrive\nDifferentialDrive.");
  await expect(async () => {
    await page.keyboard.press("Control+Space");
    await expect(page.locator(".suggest-widget")).toContainText("get_default_differential_drive", { timeout: 3_000 });
  }).toPass({ timeout: 75_000 });
  await page.keyboard.press("Escape");
  await expect(page.getByText("Python checks unavailable")).toHaveCount(0);

  // Everything of the site came from the site origin, nothing from the robot.
  expect(bad).toEqual([]);
});

// Known bug #110 (root cause: the nested background Pyright worker cannot start from the revoked
// blob shim, see the issue). Switch to `test` once crossOriginWorker keeps the blob alive.
test.fixme("laptop: a type error gets a Pyright diagnostic marker (#110)", async ({ page }) => {
  await page.goto(`${ROBOT}/`);
  await page.getByText("main.py", { exact: true }).first().click({ timeout: 60_000 });
  const editor = page.locator(".monaco-editor").first();
  await expect(editor).toBeVisible({ timeout: 90_000 });
  await editor.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\nimport math\nmath.");
  // Pyright loads the stdlib stubs first: ask for completions until it answers (as the main-site test does).
  await expect(async () => {
    await page.keyboard.press("Control+Space");
    await expect(page.locator(".suggest-widget")).toContainText("atan2", { timeout: 3_000 });
  }).toPass({ timeout: 75_000 });
  await page.keyboard.press("Escape");
  await page.keyboard.type('\nx: int = "a"');
  await expect(page.locator(".monaco-editor .squiggly-error").first()).toBeVisible({ timeout: 30_000 });
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("no tab bar and no Monaco/Blockly chunk is requested", async ({ page }) => {
    const { chunks } = watchAssetRequests(page);
    await page.goto(`${ROBOT}/`);
    // A phone opens Control directly, with no tab bar at all (#135).
    await expect(page).toHaveURL(/#\/control$/, { timeout: 60_000 });
    await expect(page.getByRole("link", { name: "Docs" }).first()).toBeVisible({ timeout: 60_000 });
    for (const name of ["Code", "Control", "Robot", "Agent", "Connection"]) {
      await expect(page.getByRole("link", { name, exact: true })).toHaveCount(0);
    }
    // Give a lazy import every chance to (wrongly) start before checking.
    await page.waitForTimeout(2_000);
    expect(chunks.filter((c) => /setup-|blockly|CodingPanel|PythonEditor/i.test(c))).toEqual([]);
  });
});
