// Tests of ConnectionManager / ManagedSession with FakeRobot-backed transports
// (specs/connection.md → "tests/app/connection/manager.test.ts").
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../app/src/connection/transports/serial", async () => (await import("./_fakes")).serialMock);
vi.mock("../../../app/src/connection/transports/ble", async () => (await import("./_fakes")).bleMock);
vi.mock("@xrpcode/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@xrpcode/core")>()),
  // See _fakes.ts: routed through globalThis to avoid an import cycle.
  WebSocketTransport: vi.fn(function (o: unknown) {
    return (globalThis as Record<string, (o: unknown) => unknown>).__fakeWebSocketTransport(o);
  }),
}));

import { FakeRobot } from "../../core/connection/fake-robot";
import { RobotBusyError, TransportClosedError, encodeXpp, utf8Decode, utf8Encode, summaryKey } from "@xrpcode/core";
import { ConnectionManager, type AppEvent } from "../../../app/src/connection/manager";
import type { KnownRobotStore } from "../../../app/src/connection/store";
import {
  FakeDiscovery,
  ID,
  ID2,
  addRobot,
  bleSeen,
  busyHosts,
  reset,
  tempStore,
  until,
  usbSeen,
  wifiMap,
} from "./_fakes";

let store: KnownRobotStore;
let disc: FakeDiscovery;
let mgr: ConnectionManager;
let events: AppEvent[];

beforeEach(async () => {
  reset();
  store = await tempStore();
  disc = new FakeDiscovery();
  mgr = new ConnectionManager(store, disc.asDiscovery(), "app-client");
  events = [];
  mgr.addListener((e) => events.push(e));
});

const known = (id: string, over = {}) => ({
  id,
  shortId: id.slice(11, 16),
  name: "robo",
  model: "XRP",
  lastIp: null,
  lastTransport: null,
  lastSeen: 1,
  bleAddress: null,
  ...over,
});

describe("summaries", () => {
  it("merges USB, Wi-Fi and Bluetooth of one robot, best = usb", async () => {
    await store.upsert(known(ID));
    disc.set({ usb: [usbSeen("/dev/a")], ble: [bleSeen("aa")], wifi: wifiMap("10.0.0.5") });
    const list = mgr.summaries();
    expect(list).toHaveLength(1);
    expect(list[0].best).toBe("usb");
    expect(Object.keys(list[0].transports).sort()).toEqual(["bluetooth", "usb", "wifi"]);
  });

  it("keeps a Bluetooth entry separate when two known robots share its short id", async () => {
    const other = "1234567890bd500a".slice(0, 11) + ID.slice(11);
    await store.upsert(known(ID));
    await store.upsert(known(other));
    disc.set({ ble: [bleSeen("aa")] });
    const list = mgr.summaries();
    expect(list).toHaveLength(3);
    expect(list.map(summaryKey)).toContain("ble:XRP-d500a");
  });

  it("lists an unidentified USB port and identifies it on connect", async () => {
    addRobot("usb", "/dev/x", ID2);
    disc.set({ usb: [usbSeen("/dev/x", null)] });
    expect(mgr.summaries().map(summaryKey)).toEqual(["usb:/dev/x"]);
    const s = await mgr.connect("usb:/dev/x");
    expect(s.robotId).toBe(ID2);
    expect(store.get(ID2)?.lastTransport).toBe("usb");
  });
});

describe("USB port without a serial number (#169)", () => {
  it("merges into its robot after connecting, until the port disappears", async () => {
    addRobot("usb", "COM10");
    disc.set({ usb: [usbSeen("COM10", null)] });
    await mgr.connect("usb:COM10");
    expect(mgr.summaries().map(summaryKey)).toEqual([ID]);
    await mgr.disconnect(ID);
    expect(mgr.summaries().map(summaryKey)).toEqual([ID]);
    disc.set({ usb: [] });
    disc.set({ usb: [usbSeen("COM10", null)] });
    expect(mgr.summaries().map(summaryKey).sort()).toEqual([ID, "usb:COM10"].sort());
  });
});

describe("Wi-Fi open", () => {
  it("is tried once more when the robot closes the socket early (#170)", async () => {
    await store.upsert(known(ID));
    const r = addRobot("wifi", "10.0.0.5");
    disc.set({ wifi: wifiMap("10.0.0.5") });
    r.transport.failNextOpen = new TransportClosedError({ code: "device_lost", message: "reset" });
    await mgr.connect(ID, { transport: "wifi" });
    expect(mgr.session(ID)).not.toBeNull();
  });
});

describe("automatic upgrade", () => {
  it("Bluetooth → Wi-Fi when Wi-Fi appears; same ManagedSession; console keeps working", async () => {
    addRobot("bluetooth", "aa");
    const wifi = addRobot("wifi", "10.0.0.5");
    await store.upsert(known(ID));
    disc.set({ ble: [bleSeen("aa")] });
    const s = await mgr.connect(ID);
    expect(s.transportKind).toBe("bluetooth");
    const seen: string[] = [];
    s.onConsole((d) => seen.push(utf8Decode(d)));
    disc.set({ wifi: wifiMap("10.0.0.5") });
    await until(() => mgr.session(ID)?.currentKind === "wifi");
    expect(mgr.session(ID)).toBe(s);
    wifi.transport.deliver(utf8Encode("hello"));
    expect(seen.join("")).toContain("hello");
    expect(events.some((e) => e.type === "state" && e.connection?.state === "switching")).toBe(true);
  });

  it("not while pinned", async () => {
    addRobot("bluetooth", "aa");
    addRobot("wifi", "10.0.0.5");
    await store.upsert(known(ID));
    disc.set({ ble: [bleSeen("aa")] });
    await mgr.connect(ID);
    await mgr.switch(ID, "bluetooth");
    disc.set({ wifi: wifiMap("10.0.0.5") });
    await new Promise((r) => setTimeout(r, 50));
    expect(mgr.session(ID)?.currentKind).toBe("bluetooth");
    // Unpinning lets it upgrade.
    await mgr.switch(ID, null);
    await until(() => mgr.session(ID)?.currentKind === "wifi");
  });

  it("waits for a queued command to finish", async () => {
    const ble = addRobot("bluetooth", "aa");
    addRobot("wifi", "10.0.0.5");
    ble.handle("SLOW", async (_c, ctx) => {
      await ctx.sleep(150);
      return "done";
    });
    await store.upsert(known(ID));
    disc.set({ ble: [bleSeen("aa")] });
    const s = await mgr.connect(ID);
    const p = s.exec("SLOW");
    await new Promise((r) => setTimeout(r, 20));
    disc.set({ wifi: wifiMap("10.0.0.5") });
    await new Promise((r) => setTimeout(r, 30));
    expect(s.currentKind).toBe("bluetooth"); // still waiting for the command
    expect((await p).stdout).toContain("done");
    await until(() => s.currentKind === "wifi");
  });

  it("not Bluetooth → Wi-Fi while a program runs", async () => {
    const ble = addRobot("bluetooth", "aa");
    addRobot("wifi", "10.0.0.5");
    ble.setProgram("/main.py", FakeRobot.programLoop());
    await store.upsert(known(ID));
    disc.set({ ble: [bleSeen("aa")] });
    const s = await mgr.connect(ID);
    const run = s.run("/main.py", () => undefined);
    await until(() => ble.busy);
    disc.set({ wifi: wifiMap("10.0.0.5") });
    await new Promise((r) => setTimeout(r, 60));
    expect(s.currentKind).toBe("bluetooth");
    await s.stop();
    expect((await run).stderr).toContain("reset");
    await until(() => s.currentKind === "wifi");
  });

  it("USB ↔ Wi-Fi while running adopts the program", async () => {
    const wifi = addRobot("wifi", "10.0.0.5");
    const usb = addRobot("usb", "/dev/a");
    wifi.setProgram("/main.py", FakeRobot.programLoop());
    await store.upsert(known(ID));
    disc.set({ wifi: wifiMap("10.0.0.5") });
    const s = await mgr.connect(ID);
    const out: string[] = [];
    const run = s.run("/main.py", (d) => out.push(utf8Decode(d)));
    await until(() => wifi.busy);
    disc.set({ usb: [usbSeen("/dev/a")] });
    await until(() => s.currentKind === "usb");
    expect(s.running).toBe(true);
    // The program ends on the robot: its raw-REPL end framing arrives over USB.
    usb.transport.deliver(utf8Encode("last line\r\n\x04\x04>"));
    const r = await run;
    expect(r.stdout).toContain("last line");
    expect(s.running).toBe(false);
  });

  it("USB ↔ Wi-Fi while running keeps the XPP window open on the new link (issue #44)", async () => {
    const wifi = addRobot("wifi", "10.0.0.5");
    const usb = addRobot("usb", "/dev/a");
    wifi.setProgram("/main.py", FakeRobot.programLoop());
    await store.upsert(known(ID));
    disc.set({ wifi: wifiMap("10.0.0.5") });
    const s = await mgr.connect(ID);
    const active: boolean[] = [];
    s.onXppActive((a) => active.push(a));
    const run = s.run("/main.py", () => {});
    await until(() => wifi.busy);
    // The gamepad program announces itself over Wi-Fi.
    wifi.transport.deliver(encodeXpp({ type: "program_start" }));
    await until(() => s.xppActive);
    disc.set({ usb: [usbSeen("/dev/a")] });
    await until(() => s.currentKind === "usb");
    expect(s.xppActive).toBe(true);
    expect(active).toEqual([true, true]);
    // Gamepad input now goes out over USB.
    const writeXpp = vi.spyOn(usb.transport, "writeXpp");
    await s.sendXpp({ type: "subscribe", id: 19, rateHz: 50 });
    expect(writeXpp).toHaveBeenCalled();
    // The adopted run ends: the window closes.
    usb.transport.deliver(utf8Encode("\x04\x04>"));
    await run;
    expect(s.xppActive).toBe(false);
  });
});

describe("loss", () => {
  it("USB unplugged while Wi-Fi is available → reconnects over Wi-Fi", async () => {
    const usb = addRobot("usb", "/dev/a");
    addRobot("wifi", "10.0.0.5");
    await store.upsert(known(ID));
    disc.set({ usb: [usbSeen("/dev/a")], wifi: wifiMap("10.0.0.5") });
    const s = await mgr.connect(ID);
    expect(s.currentKind).toBe("usb");
    const closed = vi.fn();
    s.onClose(closed);
    usb.disconnect("device_lost");
    await until(() => s.currentKind === "wifi");
    expect(closed).not.toHaveBeenCalled();
  });

  it("nothing available → closed event", async () => {
    const usb = addRobot("usb", "/dev/a");
    await store.upsert(known(ID));
    disc.set({ usb: [usbSeen("/dev/a")] });
    const s = await mgr.connect(ID);
    const closed = vi.fn();
    s.onClose(closed);
    usb.disconnect("device_lost");
    await until(() => events.some((e) => e.type === "closed"));
    expect(closed).toHaveBeenCalledWith(expect.objectContaining({ code: "device_lost" }));
    expect(mgr.session(ID)).toBeNull();
  });

  it("two failed status probes close a Wi-Fi link with device_lost", async () => {
    addRobot("wifi", "10.0.0.5");
    await store.upsert(known(ID));
    disc.set({ wifi: wifiMap("10.0.0.5") });
    await mgr.connect(ID);
    disc.set({ wifi: new Map(), wifiFailures: new Map([[ID, 1]]) });
    expect(mgr.session(ID)).not.toBeNull();
    disc.set({ wifiFailures: new Map([[ID, 2]]) });
    await until(() => events.some((e) => e.type === "closed" && e.reason.code === "device_lost"));
  });
});

describe("Wi-Fi lease", () => {
  it("busy → RobotBusyError; takeover succeeds", async () => {
    addRobot("wifi", "10.0.0.5");
    busyHosts.add("10.0.0.5");
    await store.upsert(known(ID));
    disc.set({ wifi: wifiMap("10.0.0.5") });
    await expect(mgr.connect(ID)).rejects.toBeInstanceOf(RobotBusyError);
    const s = await mgr.connect(ID, { takeover: true });
    expect(s.currentKind).toBe("wifi");
    expect(store.get(ID)?.lastIp).toBe("10.0.0.5");
  });
});

describe("Controller lease (#131)", () => {
  it("a USB connect claims before info(); the summary shows controller", async () => {
    const fake = addRobot("usb", "/dev/a");
    await store.upsert(known(ID));
    disc.set({ usb: [usbSeen("/dev/a")] });
    const session = await mgr.connect(ID);
    expect(session.control.state).toBe("controller");
    expect(fake.lease).toEqual({ clientId: "app-client", transport: "usb" });
    const claimAt = fake.commands.findIndex((c) => c.includes("claim"));
    const infoAt = fake.commands.findIndex((c) => c.includes("config.json"));
    expect(claimAt).toBeGreaterThanOrEqual(0);
    expect(claimAt).toBeLessThan(infoAt);
    expect(mgr.summaries()[0].control).toEqual({ state: "controller", holder: null, reason: null });
  });

  it("a busy claim shows read_only in the summary; takeOver makes it controller and emits robots", async () => {
    const fake = addRobot("usb", "/dev/a");
    fake.lease = { clientId: "other", transport: "wifi" };
    await store.upsert(known(ID));
    disc.set({ usb: [usbSeen("/dev/a")] });
    const session = await mgr.connect(ID);
    expect(session.control).toEqual({ state: "read_only", holder: "wifi", reason: "busy" });
    expect(mgr.summaries()[0].control?.state).toBe("read_only");

    events.length = 0;
    const control = await mgr.takeOver(ID);
    expect(control.state).toBe("controller");
    expect(mgr.summaries()[0].control?.state).toBe("controller");
    expect(events.some((e) => e.type === "robots")).toBe(true);
    expect(fake.lease?.clientId).toBe("app-client");
  });

  it("a lease notice from another device flips the summary to read_only/taken_over", async () => {
    const fake = addRobot("usb", "/dev/a");
    await store.upsert(known(ID));
    disc.set({ usb: [usbSeen("/dev/a")] });
    const session = await mgr.connect(ID);
    const seen: string[] = [];
    session.onControl((c) => seen.push(c.state));
    fake.notice("wifi", "other");
    await until(() => mgr.summaries()[0].control?.state === "read_only");
    expect(mgr.summaries()[0].control).toEqual({ state: "read_only", holder: "wifi", reason: "taken_over" });
    expect(seen).toContain("read_only");
  });

  it("a Wi-Fi link is controller; takeOver reconnects with takeover", async () => {
    addRobot("wifi", "10.0.0.5");
    await store.upsert(known(ID));
    disc.set({ wifi: wifiMap("10.0.0.5") });
    const s = await mgr.connect(ID);
    expect(s.control.state).toBe("controller");
    // (The fake gives both sockets one transport object, so only the request is checked.)
    await mgr.takeOver(ID).catch(() => undefined);
    const { WebSocketTransport } = await import("@xrpcode/core");
    expect(vi.mocked(WebSocketTransport).mock.calls.at(-1)?.[0]).toMatchObject({ takeover: true, clientId: "app-client" });
  });

  it("takeOver on a robot that is not connected is a 404", async () => {
    await expect(mgr.takeOver(ID)).rejects.toMatchObject({ status: 404, code: "not_connected" });
  });
});

describe("onSession and disconnect", () => {
  it("fires onSession once per robot and disconnect closes", async () => {
    addRobot("usb", "/dev/a");
    await store.upsert(known(ID));
    disc.set({ usb: [usbSeen("/dev/a")] });
    const onSession = vi.fn();
    mgr.onSession(onSession);
    await mgr.connect(ID);
    await mgr.disconnect(ID);
    expect(mgr.session(ID)).toBeNull();
    await mgr.connect(ID);
    expect(onSession).toHaveBeenCalledTimes(1);
    expect(mgr.summaries()[0].connection?.state).toBe("connected");
  });
});
