import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { loadSettings } from "../../../app/src/settings";
import { tempDir } from "./_helpers";

describe("settings", () => {
  it("creates a client id on first load and keeps it afterwards", async () => {
    const p = join(await tempDir(), "settings.json");
    const first = await loadSettings(p);
    expect(first.firstRun).toBe(true);
    expect(first.settings.clientId).toMatch(/^[0-9a-f]{32}$/);
    expect(first.settings).toMatchObject({ autostart: true, devMode: false, extraOrigins: [], workspacesDir: null, codexPath: null });
    const second = await loadSettings(p);
    expect(second.firstRun).toBe(false);
    expect(second.settings.clientId).toBe(first.settings.clientId);
  });

  it("recreates a corrupt file and keeps the bad one", async () => {
    const p = join(await tempDir(), "settings.json");
    await writeFile(p, "garbage");
    const { settings, firstRun } = await loadSettings(p);
    expect(firstRun).toBe(true);
    expect(existsSync(p + ".bad")).toBe(true);
    expect((await loadSettings(p)).settings.clientId).toBe(settings.clientId);
  });

  it("fills missing fields with defaults", async () => {
    const p = join(await tempDir(), "settings.json");
    await writeFile(p, JSON.stringify({ clientId: "a".repeat(32), devMode: true }));
    const { settings, firstRun } = await loadSettings(p);
    expect(firstRun).toBe(false);
    expect(settings).toMatchObject({ devMode: true, autostart: true, extraOrigins: [] });
  });
});
