// Shared test helpers for the App shell tests.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Settings } from "../../../app/src/settings";

export const HOST_HEADER = "127.0.0.1:27823";
export const WEBSITE = "https://xrpcode.cornellcuprobotics.com";

export function makeSettings(over: Partial<Settings> = {}): Settings {
  return {
    clientId: "0123456789abcdef0123456789abcdef",
    autostart: true,
    devMode: false,
    extraOrigins: [],
    workspacesDir: null,
    codexPath: null,
    ...over,
  };
}

export const tempDir = () => mkdtemp(join(tmpdir(), "xrpcode-test-"));
