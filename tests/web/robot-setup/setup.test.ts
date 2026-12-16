// Tests for board.ts, updates.ts, power.ts and the two build scripts
// (specs/robot-setup.md -> Tests -> setup.test.ts).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReplRobotSession } from "@xrpcode/core";
import { boardIdFor } from "../../../web/src/robot-setup/board";
import { checkPower } from "../../../web/src/robot-setup/power";
import { checkUpdates, installLibrary, isVersionNewer } from "../../../web/src/robot-setup/updates";
import { FakeRobot, type FakeRobotOptions } from "../../core/connection/fake-robot";
// @ts-expect-error plain .mjs script without types
import { fetchFirmware } from "../../../web/scripts/fetch-xrp-firmware.mjs";

const WEB = path.resolve(__dirname, "../../../web");

async function setup(opts: FakeRobotOptions = {}) {
  const fake = new FakeRobot({ kind: "usb", ...opts });
  await fake.transport.open();
  return { fake, session: new ReplRobotSession(fake.transport) };
}

// --- fixture firmware-loader tree served through a stubbed `fetch` ------------------------
/** URL path (below /firmware-loader/) -> body. One board, two XRPLib releases. */
const SERVED: Record<string, string> = {
  "boards/xrp-2350/micropython/project.json": JSON.stringify({ title: "MP", micropython: "mp-1", xrplib: "lib-3.0.0" }),
  "boards/xrp-2350/micropython-firmware/index.json": JSON.stringify({
    versions: [{ id: "mp-1", name: "MP", dir: "1.28.0", version: "1.28.0", uf2: "fw.uf2" }],
  }),
  "boards/XRPLib/index.json": JSON.stringify({
    versions: [
      { id: "lib-2.2.3", name: "2.2.3", dir: "2.2.3", version: "2.2.3" },
      { id: "lib-3.0.0", name: "3.0.0", dir: "3.0.0", version: "3.0.0" },
    ],
  }),
  "boards/XRPLib/3.0.0/files.json": JSON.stringify([
    ["/lib/XRPLib/__init__.py", "XRPLib/__init__.py"],
    ["/lib/XRPLib/defaults.py", "XRPLib/defaults.py"],
    ["/lib/ble/__init__.py", "ble/__init__.py"],
    ["/main.py", "main.py"], // XRP local owns /main.py: installLibrary must skip it (#156)
  ]),
  "boards/XRPLib/3.0.0/XRPLib/__init__.py": "# new init\n",
  "boards/XRPLib/3.0.0/XRPLib/defaults.py": "# new defaults\n",
  "boards/XRPLib/3.0.0/ble/__init__.py": "# new ble\n",
  "boards/XRPLib/3.0.0/main.py": "# official main\n",
};

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const key = new URL(url, "http://localhost").pathname.replace(/^\/firmware-loader\//, "");
      return key in SERVED ? new Response(SERVED[key]) : new Response("nope", { status: 404 });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("boardIdFor / isVersionNewer", () => {
  it("maps the three official model strings", () => {
    expect(boardIdFor({ model: "SparkFun XRP Controller with RP2350" })).toBe("xrp-2350");
    expect(boardIdFor({ model: "SparkFun XRP Controller (Beta) with RP2040" })).toBe("xrp-beta");
    expect(boardIdFor({ model: "NanoXRP with RP2040" })).toBe("xrp-nano");
    expect(boardIdFor({ model: "Some other board" })).toBeNull();
  });
  it("compares versions numerically", () => {
    expect(isVersionNewer("2026.10.1", "2.2.3")).toBe(true);
    expect(isVersionNewer("2.1.4", "2.1.4")).toBe(false);
    expect(isVersionNewer("2.2.3", "2.10.0")).toBe(false);
  });
});

describe("checkUpdates", () => {
  it("reports needed for an old library and old MicroPython", async () => {
    const { fake, session } = await setup({ files: { "/lib/XRPLib/version.py": "__version__ = '2.2.3'\n" }, firmware: "1.25.0" });
    void fake;
    const c = await checkUpdates(session);
    expect(c.boardId).toBe("xrp-2350");
    expect(c.xrplib).toMatchObject({ latest: "3.0.0", needed: true });
    expect(c.micropython).toMatchObject({ latest: "1.28.0", needed: true });
  });
  it("reports nothing needed when current", async () => {
    const { session } = await setup({ files: { "/lib/XRPLib/version.py": "__version__ = '3.0.0'\n" }, firmware: "1.28.0" });
    const c = await checkUpdates(session);
    expect(c.xrplib.needed).toBe(false);
    expect(c.micropython.needed).toBe(false);
  });
});

describe("installLibrary", () => {
  it("replaces only the manifest's library folders, writes version.py, then reconnects", async () => {
    const { fake, session } = await setup({
      files: {
        "/lib/XRPLib/old.py": "old",
        "/lib/ble/old.py": "old",
        "/lib/xrpcode/config.json": '{"name":"x"}',
        "/lib/mylib/a.py": "keep",
        "/main.py": "print(1)",
      },
    });
    const reconnect = vi.fn(async () => {});
    const progress: number[] = [];
    await installLibrary(session, (p) => progress.push(p), reconnect);

    expect(fake.files.has("/lib/XRPLib/old.py")).toBe(false);
    expect(fake.files.has("/lib/ble/old.py")).toBe(false);
    expect(fake.files.has("/lib/XRPLib/__init__.py")).toBe(true);
    expect(fake.files.has("/lib/XRPLib/defaults.py")).toBe(true);
    expect(fake.files.has("/lib/ble/__init__.py")).toBe(true);
    expect(new TextDecoder().decode(fake.files.get("/lib/XRPLib/version.py")!)).toBe("__version__ = '3.0.0'\n");
    // Untouched.
    expect(fake.files.has("/lib/xrpcode/config.json")).toBe(true);
    expect(fake.files.has("/lib/mylib/a.py")).toBe(true);
    expect(new TextDecoder().decode(fake.files.get("/main.py")!)).toBe("print(1)"); // manifest /main.py skipped (#156)
    // Reset first, then reconnect.
    expect(fake.commands.some((c) => c.includes("machine.reset()"))).toBe(true);
    expect(reconnect).toHaveBeenCalledTimes(1);
    expect(progress.at(-1)).toBe(100);
  });
});

describe("checkPower", () => {
  /** Makes the fake answer the ADC snippet with `raw`. */
  async function robot(raw: number, kind: "usb" | "bluetooth", model?: string) {
    const r = await setup({ kind, ...(model ? { model } : {}) });
    r.fake.handle("from machine import ADC, Pin", () => `${raw}\r\n`);
    return r.session;
  }
  it("maps raw readings per transport", async () => {
    expect(await checkPower(await robot(24533, "usb"))).toBe("ok"); // 5.24 V
    expect(await checkPower(await robot(1000, "usb"))).toBe("switch_off"); // 0.2 V
    expect(await checkPower(await robot(1000, "bluetooth"))).toBe("switch_off");
    expect(await checkPower(await robot(20000, "bluetooth"))).toBe("battery_low"); // 4.27 V
    expect(await checkPower(await robot(24533, "bluetooth"))).toBe("ok");
    // NanoXRP has no switch reading; its battery floor is 3.6 V.
    expect(await checkPower(await robot(1000, "usb", "NanoXRP with RP2040"))).toBe("ok");
    expect(await checkPower(await robot(18000, "bluetooth", "NanoXRP with RP2040"))).toBe("ok"); // 3.85 V
    expect(await checkPower(await robot(16000, "bluetooth", "NanoXRP with RP2040"))).toBe("battery_low"); // 3.42 V
  });
});

describe("build scripts", () => {
  /** A gzipped tar shaped like a GitHub release tarball: <root>/boards/... */
  function releaseTarball(): Buffer {
    const tmp = mkdtempSync(path.join(os.tmpdir(), "rel-"));
    mkdirSync(path.join(tmp, "XRP_Firmware-abc", "boards", "xrp-2350"), { recursive: true });
    writeFileSync(path.join(tmp, "XRP_Firmware-abc", "boards", "xrp-2350", "x.json"), "{}");
    const out = path.join(tmp, "r.tar.gz");
    expect(spawnSync("tar", ["-czf", out, "-C", tmp, "XRP_Firmware-abc"]).status).toBe(0);
    return readFileSync(out);
  }

  it("fetch-xrp-firmware stages boards/ and RELEASE, then skips an already staged tag", async () => {
    const webDir = mkdtempSync(path.join(os.tmpdir(), "web-"));
    const tar = releaseTarball();
    const fetchFn = vi.fn(async (url: string) =>
      url.includes("releases/latest")
        ? new Response(JSON.stringify({ tag_name: "v9.9.9", tarball_url: "https://example.test/tar" }))
        : new Response(tar),
    );
    const quiet = () => {};
    expect(await fetchFirmware({ webDir, fetchFn, log: quiet })).toBe("staged");
    const root = path.join(webDir, "public", "firmware-loader");
    expect(readFileSync(path.join(root, "RELEASE"), "utf8").trim()).toBe("v9.9.9");
    expect(existsSync(path.join(root, "boards", "xrp-2350", "x.json"))).toBe(true);
    // Second run: the tag is staged, the tarball is not downloaded again.
    fetchFn.mockClear();
    fetchFn.mockImplementation(async () => new Response(JSON.stringify({ tag_name: "v9.9.9", tarball_url: "u" })));
    expect(await fetchFirmware({ webDir, fetchFn, log: quiet })).toBe("skipped");
    expect(fetchFn).toHaveBeenCalledTimes(1); // only the release lookup
  });

  it("fetch-xrp-firmware --offline never touches the network", async () => {
    const webDir = mkdtempSync(path.join(os.tmpdir(), "web-"));
    const fetchFn = vi.fn();
    expect(await fetchFirmware({ webDir, offline: true, fetchFn, log: () => {} })).toBe("offline-missing");
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("gen-firmware-manifests writes files.json with device destinations", () => {
    const webDir = mkdtempSync(path.join(os.tmpdir(), "web-"));
    const rel = path.join(webDir, "public", "firmware-loader", "boards", "XRPLib", "1.0.0");
    for (const f of ["XRPLib/__init__.py", "ble/__init__.py", "XRPExamples/a.py"]) {
      mkdirSync(path.dirname(path.join(rel, f)), { recursive: true });
      writeFileSync(path.join(rel, f), "#");
    }
    const r = spawnSync("node", [path.join(WEB, "scripts", "gen-firmware-manifests.mjs"), "--web-dir", webDir]);
    expect(r.status).toBe(0);
    const files = JSON.parse(readFileSync(path.join(rel, "files.json"), "utf8")) as [string, string][];
    expect(files).toContainEqual(["/lib/XRPLib/__init__.py", "XRPLib/__init__.py"]);
    expect(files).toContainEqual(["/lib/ble/__init__.py", "ble/__init__.py"]);
    expect(files).toContainEqual(["/XRPExamples/a.py", "XRPExamples/a.py"]);
  });
});
