// Hardware checks of the app's Connection code against a real XRP
// (specs/connection.md → "tests/hardware/connection.test.ts"). Run manually:
//   npx vitest run --project hardware tests/hardware/connection.test.ts
//
// USB needs an XRP on a serial port. Bluetooth runs only with XRP_BLE=1 (needs
// an adapter); Wi-Fi only with XRP_WIFI_HOST=<ip> (needs the XRP local service).
// Only temporary files named /xrpcode_hwtest* are written, and they are removed.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  RobotBusyError,
  ReplRobotSession,
  WebSocketTransport,
  fetchRobotStatus,
  utf8Decode,
  type RobotInfo,
} from "@xrpcode/core";
import { SerialTransport, listXrpPorts } from "../../app/src/connection/transports/serial";
import { BleTransport, scanXrpDevices, type BleDevice } from "../../app/src/connection/transports/ble";
import { Discovery } from "../../app/src/connection/discovery";
import { ConnectionManager } from "../../app/src/connection/manager";
import { KnownRobotStore } from "../../app/src/connection/store";

const TMP = "/xrpcode_hwtest";
const ports = await listXrpPorts().catch(() => []);
const WIFI_HOST = process.env.XRP_WIFI_HOST;

describe.skipIf(ports.length === 0)("USB (SerialTransport)", () => {
  let session: ReplRobotSession;
  let info: RobotInfo;

  beforeAll(async () => {
    const t = new SerialTransport(ports[0].path);
    await t.open();
    session = new ReplRobotSession(t);
    info = await session.info();
  }, 20_000);

  afterAll(async () => {
    // Remove the temporary files (ignore the ones that do not exist).
    for (const p of [`${TMP}.bin`, `${TMP}_run.py`, `${TMP}_loop.py`]) await session?.remove(p).catch(() => undefined);
    const left = (await session.listDir("/")).filter((e) => e.name.startsWith("xrpcode_hwtest"));
    await session?.close();
    expect(left).toEqual([]);
  });

  it("serial number equals info().id; info is complete", () => {
    console.log("robot info:", JSON.stringify(info));
    expect(ports[0].serialNumber).toBe(info.id);
    expect(info.id).toMatch(/^[0-9a-f]{16}$/);
    expect(info.shortId).toBe(info.id.slice(11, 16));
    expect(info.firmware).toMatch(/^\d+\.\d+\.\d+/);
  });

  it("round-trips a 10 kB file", async () => {
    const data = new Uint8Array(10 * 1024).map((_, i) => (i * 7 + 3) & 0xff);
    const progress: number[] = [];
    await session.writeFile(`${TMP}.bin`, data, (done) => progress.push(done));
    const back = await session.readFile(`${TMP}.bin`);
    expect(back).toEqual(data);
    expect(progress.at(-1)).toBe(data.length);
    expect((await session.listDir("/")).some((e) => e.name === "xrpcode_hwtest.bin" && e.size === data.length)).toBe(true);
  }, 60_000);

  it("runs a 3-line program with streamed output", async () => {
    await session.writeFile(`${TMP}_run.py`, new TextEncoder().encode("import time\nfor i in range(3):\n print('line', i); time.sleep(0.2)\n"));
    const chunks: { at: number; text: string }[] = [];
    const start = Date.now();
    const r = await session.run(`${TMP}_run.py`, (d) => chunks.push({ at: Date.now() - start, text: utf8Decode(d) }));
    expect(r.stderr).toBe("");
    const text = chunks.map((c) => c.text).join("");
    expect(text).toContain("line 0");
    expect(text).toContain("line 2");
    // Streamed: the first line arrived well before the program ended.
    const first = chunks.find((c) => c.text.includes("line 0"))!;
    expect(first.at).toBeLessThan(Date.now() - start - 250);
  }, 30_000);

  it("stops `while True: pass` within 1 s, then resets the motors", async () => {
    // Spins the left motor slowly, then busy-loops.
    await session.writeFile(
      `${TMP}_loop.py`,
      new TextEncoder().encode("from XRPLib.defaults import *\nleft_motor.set_effort(0.3)\nwhile True:\n pass\n"),
    );
    const run = session.run(`${TMP}_loop.py`, () => undefined);
    await new Promise((r) => setTimeout(r, 1500));
    expect(session.running).toBe(true);
    await expect(session.exec("print(1)")).rejects.toBeInstanceOf(RobotBusyError);
    const t0 = Date.now();
    await session.stop();
    const result = await run;
    const ms = Date.now() - t0;
    console.log(`stop took ${ms} ms (incl. motor reset); stderr: ${result.stderr.trim().split("\n").at(-1)}`);
    expect(ms).toBeLessThan(1000);
    expect(result.stderr).toContain("KeyboardInterrupt");
    // The motor reset ran: the encoder no longer moves.
    const pos = async () =>
      Number((await session.exec("from XRPLib.defaults import *\nprint(left_motor.get_position_counts())")).stdout.trim());
    const a = await pos();
    await new Promise((r) => setTimeout(r, 400));
    const b = await pos();
    console.log(`left encoder after stop: ${a} → ${b}`);
    expect(Math.abs(b - a)).toBeLessThan(5);
  }, 30_000);
});

describe.skipIf(ports.length === 0)("USB through Discovery + ConnectionManager", () => {
  it("discovers the port by serial number, connects and reads info", async () => {
    const dir = await mkdtemp(join(tmpdir(), "xrpcode-hw-"));
    const store = new KnownRobotStore(join(dir, "robots.json"));
    const discovery = new Discovery(store, () => undefined);
    const manager = new ConnectionManager(store, discovery, "hardware-test");
    discovery.start();
    try {
      const id = ports[0].serialNumber!;
      const end = Date.now() + 5000;
      while (!manager.summaries().some((s) => s.id === id && s.best === "usb") && Date.now() < end) {
        await new Promise((r) => setTimeout(r, 100));
      }
      const session = await manager.connect(id);
      expect(session.currentKind).toBe("usb");
      expect((await session.info()).id).toBe(id);
      expect(store.get(id)?.lastTransport).toBe("usb");
      await manager.disconnect(id);
      expect(manager.session(id)).toBeNull();
    } finally {
      await discovery.stop();
    }
  }, 30_000);
});

describe.skipIf(process.env.XRP_BLE !== "1")("Bluetooth (BleTransport)", () => {
  it("info and a 150-character line", async () => {
    const device = await new Promise<BleDevice>((resolve, reject) => {
      const scan = scanXrpDevices((d) => {
        void scan.stop();
        resolve(d);
      });
      setTimeout(() => reject(new Error("No XRP found over Bluetooth")), 15_000);
    });
    const t = new BleTransport(device.peripheral);
    await t.open();
    console.log(`Bluetooth ${device.name}: mtu = ${t.mtu}`);
    const s = new ReplRobotSession(t);
    try {
      expect((await s.info()).shortId).toBe(device.shortId);
      expect((await s.exec("print('x'*150)")).stdout.trim()).toBe("x".repeat(150));
    } finally {
      await s.close();
    }
  }, 60_000);
});

describe.skipIf(!WIFI_HOST)("Wi-Fi (WebSocketTransport, XRP local service)", () => {
  it("status, console, stop, busy and takeover", async () => {
    const host = WIFI_HOST!;
    const status = await fetchRobotStatus(host);
    expect(status?.id).toMatch(/^[0-9a-f]{16}$/);
    const a = new WebSocketTransport({ host, clientId: "hw-test-a" });
    await a.open();
    const s = new ReplRobotSession(a);
    try {
      await s.writeFile(`${TMP}_loop.py`, new TextEncoder().encode("while True:\n pass\n"));
      const run = s.run(`${TMP}_loop.py`, () => undefined);
      await new Promise((r) => setTimeout(r, 500));
      const t0 = Date.now();
      await s.stop();
      await run;
      expect(Date.now() - t0).toBeLessThan(1000);
      await expect(new WebSocketTransport({ host, clientId: "hw-test-b" }).open()).rejects.toBeInstanceOf(RobotBusyError);
      const b = new WebSocketTransport({ host, clientId: "hw-test-b", takeover: true });
      const closed = new Promise<string>((r) => a.onClose((reason) => r(reason.code)));
      await b.open();
      expect(await closed).toBe("taken_over");
      const s2 = new ReplRobotSession(b);
      await s2.remove(`${TMP}_loop.py`).catch(() => undefined);
      await s2.close();
    } finally {
      await s.close().catch(() => undefined);
    }
  }, 60_000);
});
