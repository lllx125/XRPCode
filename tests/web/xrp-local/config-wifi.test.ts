// Tests for robot-config.ts and wifi.ts (specs/xrp-local.md -> Tests -> config-wifi.test.ts).
import { describe, expect, it, vi } from "vitest";

// Installing ~25 KB through the fake REPL takes seconds.
vi.setConfig({ testTimeout: 60000 });
import { ReplRobotSession, RobotError } from "@xrpcode/core";
import { SERVICE_FILES, SERVICE_VERSION } from "../../../web/src/xrp-local/install";
import { DEFAULT_CONFIG, readConfig, setName, setWifiEnabled, wirelessMode } from "../../../web/src/xrp-local/robot-config";
import {
  SNIPPET_SCAN_WIFI,
  WifiFailedError,
  scanWifi,
  setupWifi,
  snippetTestWifi,
  wifiFailureReason,
} from "../../../web/src/xrp-local/wifi";
import { FakeRobot, type FakeRobotOptions } from "../../core/connection/fake-robot";

const CONFIG = "/lib/xrpcode/config.json";
const WIFI_TEST = "import network,time,json";

async function setup(opts: FakeRobotOptions = {}) {
  const fake = new FakeRobot({ kind: "usb", ...opts });
  await fake.transport.open();
  return { fake, session: new ReplRobotSession(fake.transport) };
}

/** Makes the fake answer the Wi-Fi test snippet with `reply`. */
function answerWifiTest(fake: FakeRobot, reply: object) {
  fake.handle(WIFI_TEST, (code) => (code.includes("w.connect(") ? JSON.stringify(reply) + "\r\n" : undefined));
}

describe("readConfig / setName", () => {
  it("gives the defaults for a missing file and for invalid JSON", async () => {
    const a = await setup();
    expect(await readConfig(a.session)).toEqual(DEFAULT_CONFIG);
    const b = await setup({ files: { [CONFIG]: "{not json" } });
    expect(await readConfig(b.session)).toEqual(DEFAULT_CONFIG);
  });

  it("keeps unknown keys through setName", async () => {
    const { fake, session } = await setup({ files: { [CONFIG]: JSON.stringify({ extra: 5, name: "old" }) } });
    await setName(session, "new-name");
    expect(JSON.parse(fake.readText(CONFIG)!)).toMatchObject({ extra: 5, name: "new-name", version: 1 });
  });

  it("rejects an invalid name and writes nothing", async () => {
    const { fake, session } = await setup();
    await expect(setName(session, "Bad Name")).rejects.toMatchObject({ code: "invalid_name" });
    expect(fake.readText(CONFIG)).toBeNull();
  });
});

describe("wirelessMode / setWifiEnabled (issue #89)", () => {
  const installed = () => Object.fromEntries(SERVICE_FILES.map((f) => [f.path, f.content]));

  it("wirelessMode is wifi only for a saved, enabled network", () => {
    const base = { ...DEFAULT_CONFIG };
    expect(wirelessMode(base)).toBe("bluetooth");
    expect(wirelessMode({ ...base, wifi: { ssid: "Lab", password: "" } })).toBe("wifi");
    expect(wirelessMode({ ...base, wifi: { ssid: "Lab", password: "", enabled: false } })).toBe("bluetooth");
    expect(wirelessMode({ ...base, wifi: { ssid: "", password: "" } })).toBe("bluetooth");
  });

  it("sets enabled and keeps ssid, password and unknown keys", async () => {
    const cfg = { version: 1, extra: 7, wifi: { ssid: "Lab", password: "pw" } };
    const { fake, session } = await setup({ files: { ...installed(), [CONFIG]: JSON.stringify(cfg) } });
    await setWifiEnabled(session, false);
    expect(JSON.parse(fake.readText(CONFIG)!)).toMatchObject({ extra: 7, wifi: { ssid: "Lab", password: "pw", enabled: false } });
    await setWifiEnabled(session, true);
    expect(JSON.parse(fake.readText(CONFIG)!).wifi.enabled).toBe(true);
  });

  it("throws wifi_not_configured without a network and writes nothing", async () => {
    const { fake, session } = await setup({ files: installed() });
    await expect(setWifiEnabled(session, true)).rejects.toMatchObject({ code: "wifi_not_configured" });
    expect(fake.readText(CONFIG)).toBeNull();
  });

  it("updates an outdated service first", async () => {
    const cfg = { version: 1, wifi: { ssid: "Lab", password: "" } };
    const files = { ...installed(), "/lib/xrpcode/VERSION": "0.0.0\n", [CONFIG]: JSON.stringify(cfg) };
    const { fake, session } = await setup({ files });
    await setWifiEnabled(session, false);
    expect(fake.readText("/lib/xrpcode/VERSION")?.trim()).toBe(SERVICE_VERSION);
    expect(JSON.parse(fake.readText(CONFIG)!).wifi.enabled).toBe(false);
  });
});

describe("setupWifi", () => {
  const args = { ssid: "Lab", password: "pw", name: "bot-1" };
  const installed = () => Object.fromEntries(SERVICE_FILES.map((f) => [f.path, f.content]));

  it("installs the service only when missing or outdated", async () => {
    const fresh = await setup();
    answerWifiTest(fresh.fake, { ok: true, ip: "10.0.0.9" });
    await setupWifi(fresh.session, args);
    expect(fresh.fake.readText("/lib/xrpcode/VERSION")?.trim()).toBe(SERVICE_VERSION);

    const current = await setup({ files: installed() });
    answerWifiTest(current.fake, { ok: true, ip: "10.0.0.9" });
    await setupWifi(current.session, args);
    // Already current: no file write snippet touched start.py.
    expect(current.fake.commands.some((c) => c.includes("/lib/xrpcode/start.py"))).toBe(false);

    const old = await setup({ files: { ...installed(), "/lib/xrpcode/VERSION": "0.0.0\n" } });
    answerWifiTest(old.fake, { ok: true, ip: "10.0.0.9" });
    await setupWifi(old.session, args);
    expect(old.fake.readText("/lib/xrpcode/VERSION")?.trim()).toBe(SERVICE_VERSION);
  });

  it("throws wifi_failed with the status and leaves config.json unchanged", async () => {
    const before = JSON.stringify({ version: 1, name: "keep" });
    const { fake, session } = await setup({ files: { ...installed(), [CONFIG]: before } });
    answerWifiTest(fake, { ok: false, status: -2 });
    const err = await setupWifi(session, args).catch((e) => e);
    expect(err).toBeInstanceOf(WifiFailedError);
    expect(err).toBeInstanceOf(RobotError);
    expect(err).toMatchObject({ code: "wifi_failed", status: -2 });
    expect(fake.readText(CONFIG)).toBe(before);
  });

  it("reports the steps through onStep in order", async () => {
    // Service missing: installing, joining, saving.
    const a = await setup();
    answerWifiTest(a.fake, { ok: true, ip: "10.0.0.2" });
    const stepsA: string[] = [];
    await setupWifi(a.session, { ...args, onStep: (s) => stepsA.push(s) });
    expect(stepsA).toEqual(["installing", "joining", "saving"]);

    // Service installed and join fails: stops after joining.
    const b = await setup({ files: installed() });
    answerWifiTest(b.fake, { ok: false, status: -3 });
    const stepsB: string[] = [];
    await setupWifi(b.session, { ...args, onStep: (s) => stepsB.push(s) }).catch(() => undefined);
    expect(stepsB).toEqual(["joining"]);
  });

  it("writes name, wifi and bluetooth_when_wifi on success and returns the IP", async () => {
    const { fake, session } = await setup({ files: installed() });
    answerWifiTest(fake, { ok: true, ip: "192.168.1.7" });
    await expect(setupWifi(session, args)).resolves.toEqual({ ip: "192.168.1.7" });
    expect(JSON.parse(fake.readText(CONFIG)!)).toMatchObject({
      name: "bot-1",
      wifi: { ssid: "Lab", password: "pw" },
      bluetooth_when_wifi: false,
    });
  });

  it("without a name keeps the config's name (issue #89)", async () => {
    const before = JSON.stringify({ version: 1, name: "keep" });
    const { fake, session } = await setup({ files: { ...installed(), [CONFIG]: before } });
    answerWifiTest(fake, { ok: true, ip: "10.0.0.3" });
    await setupWifi(session, { ssid: "Lab", password: "pw" });
    expect(JSON.parse(fake.readText(CONFIG)!)).toMatchObject({ name: "keep", wifi: { ssid: "Lab", password: "pw" } });
  });

  it("rejects an invalid name before touching the robot", async () => {
    const { fake, session } = await setup();
    await expect(setupWifi(session, { ...args, name: "Bad Name" })).rejects.toMatchObject({ code: "invalid_name" });
    expect(fake.commands).toEqual([]);
  });
});

describe("snippets", () => {
  it("snippetTestWifi embeds quotes and backslashes as JSON.stringify", () => {
    const ssid = 'a"b\\c';
    const code = snippetTestWifi(ssid, "p'w");
    expect(code).toContain(`w.connect(${JSON.stringify(ssid)},${JSON.stringify("p'w")})`);
  });

  it("snippetTestWifi disconnects first and ignores a negative status during the grace period", () => {
    const code = snippetTestWifi("Lab", "");
    // Disconnect clears the stale status before the new connect.
    expect(code.indexOf("w.disconnect()")).toBeLessThan(code.indexOf("w.connect("));
    // A negative status ends the wait only after 3000 ms.
    expect(code).toContain("e>=3000 and w.status()<0");
    expect(code).toContain("e>=20000");
  });

  it("wifiFailureReason maps CYW43 link status codes", () => {
    expect(wifiFailureReason(-3)).toBe("wrong_password");
    expect(wifiFailureReason(-2)).toBe("not_found");
    expect(wifiFailureReason(1)).toBe("no_ip");
    expect(wifiFailureReason(2)).toBe("no_ip");
    expect(wifiFailureReason(-1)).toBe("failed");
    expect(wifiFailureReason(0)).toBe("failed");
  });

  it("scanWifi parses 12 entries", async () => {
    const { fake, session } = await setup();
    const nets = Array.from({ length: 12 }, (_, i) => [`net-${i}`.padEnd(32, "x"), -40 - i, i % 2 === 0]);
    fake.handle(SNIPPET_SCAN_WIFI.slice(0, 30), () => "[" + nets.map((n) => JSON.stringify(n)).join(",\r\n") + "]\r\n");
    const list = await scanWifi(session);
    expect(list).toHaveLength(12);
    expect(list[0]).toEqual({ ssid: nets[0][0], rssi: -40, open: true });
  });

  it("the scan snippet prints one short line per 32-character SSID", () => {
    // The snippet joins entries with ",\n"; a worst-case ASCII entry stays under 160 characters.
    const line = JSON.stringify(["x".repeat(32), -100, false]) + ",";
    expect(line.length).toBeLessThan(160);
    expect(SNIPPET_SCAN_WIFI).toContain(",\\n'.join");
  });
});
