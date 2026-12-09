import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { copyUf2, findBootselDrive, firmwareUrlAllowed, FIRMWARE_URL_PREFIX } from "../../../app/src/robot-setup/bootsel";

/** A temp "volumes" folder with a plain volume and a BOOTSEL volume. */
function volumes() {
  const root = mkdtempSync(path.join(os.tmpdir(), "vols-"));
  mkdirSync(path.join(root, "USBSTICK"));
  const boot = path.join(root, "RP2350");
  mkdirSync(boot);
  writeFileSync(path.join(boot, "INFO_UF2.TXT"), "UF2 Bootloader\nModel: Raspberry Pi RP2350\n");
  return { boot, list: async () => [path.join(root, "USBSTICK"), boot] };
}

describe("findBootselDrive", () => {
  it("finds the volume holding INFO_UF2.TXT", async () => {
    const v = volumes();
    expect(await findBootselDrive(2000, { listVolumes: v.list, pollMs: 10 })).toBe(v.boot);
  });
  it("returns null on timeout", async () => {
    expect(await findBootselDrive(50, { listVolumes: async () => [], pollMs: 10 })).toBeNull();
  });
});

describe("copyUf2", () => {
  const url = FIRMWARE_URL_PREFIX + "boards/x/fw.uf2";
  it("writes firmware.uf2 to the drive", async () => {
    const v = volumes();
    const fetchFn = (async () => new Response(new Uint8Array([1, 2, 3]))) as typeof fetch;
    await copyUf2(url, { listVolumes: v.list, fetchFn, pollMs: 10 });
    expect([...readFileSync(path.join(v.boot, "firmware.uf2"))]).toEqual([1, 2, 3]);
  });
  it("refuses a URL outside the firmware-loader path", async () => {
    const v = volumes();
    await expect(copyUf2("https://evil.example/fw.uf2", { listVolumes: v.list })).rejects.toThrow(/firmware-loader/);
    expect(existsSync(path.join(v.boot, "firmware.uf2"))).toBe(false);
  });
  it("allows the local dev servers' firmware-loader path only in dev mode (issue #44)", () => {
    expect(firmwareUrlAllowed("http://localhost:5173/firmware-loader/x.uf2", false)).toBe(false);
    expect(firmwareUrlAllowed("http://localhost:5173/firmware-loader/x.uf2", true)).toBe(true);
    expect(firmwareUrlAllowed("http://localhost:5173/other/x.uf2", true)).toBe(false);
    expect(firmwareUrlAllowed(FIRMWARE_URL_PREFIX + "x.uf2", false)).toBe(true);
  });

  it("reports no_bootsel_drive", async () => {
    await expect(copyUf2(url, { listVolumes: async () => [], timeoutMs: 30, pollMs: 10 })).rejects.toMatchObject({
      code: "no_bootsel_drive",
    });
  });
});
