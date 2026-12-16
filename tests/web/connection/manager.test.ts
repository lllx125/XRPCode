// BrowserConnectionManager with FakeRobot transports injected through `deps.createTransport`.
import type { RobotSummary } from "@xrpcode/core";
import { RobotBusyError, RobotMismatchError } from "@xrpcode/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrowserConnectionManager, getBrowserClientId } from "@/connection/manager";
import type { Environment } from "@/connection/environment";
import { FakeRobot } from "../../core/connection/fake-robot";

const env = (o: Partial<Environment> = {}): Environment => ({
  os: "windows",
  mobile: false,
  webSerial: false,
  webBluetooth: false,
  onRobotPage: false,
  appSupported: true,
  ...o,
});

/** The factory contract: the returned transport is already open. */
const opened = (f: FakeRobot) => async () => {
  await f.transport.open();
  return f.transport;
};

/** In-memory Storage. */
function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

const summaryOf = (over: Partial<RobotSummary> = {}): RobotSummary => ({
  id: null,
  shortId: null,
  name: null,
  model: null,
  transports: { usb: { available: true, detail: "USB port 1" } },
  best: "usb",
  connection: null,
  running: null,
  control: null,
  lastSeen: null,
  ...over,
});

afterEach(() => vi.unstubAllGlobals());

describe("getBrowserClientId", () => {
  it("is stable and stored", () => {
    const s = memoryStorage();
    const a = getBrowserClientId(s);
    expect(a).toBeTruthy();
    expect(getBrowserClientId(s)).toBe(a);
    expect(s.getItem("xrpcode.clientId")).toBe(a);
  });
});

/** A granted XRP serial port as `grantedXrpPorts()` sees it. */
async function fakePort() {
  const { XRP_USB_IDS } = await import("@xrpcode/core");
  return { getInfo: () => ({ usbVendorId: XRP_USB_IDS[0].vendorId, usbProductId: XRP_USB_IDS[0].productId }) };
}
const stubPorts = (ports: object[]) =>
  vi.stubGlobal("navigator", { ...navigator, serial: { getPorts: async () => ports, addEventListener: () => undefined } });

/** Remembers `robots` (over USB) in `storage` by connecting to each once. */
async function rememberRobots(storage: Storage, robots: FakeRobot[]) {
  for (const r of robots) {
    const mgr = new BrowserConnectionManager(env(), storage, { createTransport: opened(r) });
    await mgr.connect(summaryOf(), "usb");
    await mgr.closeAll();
  }
}

describe("list", () => {
  it("does not list a granted Bluetooth device without a live link", async () => {
    const fake = new FakeRobot({ kind: "usb" });
    const storage = memoryStorage();
    await rememberRobots(storage, [fake]);

    vi.stubGlobal("navigator", { ...navigator, bluetooth: { getDevices: async () => [{ name: "XRP-" + fake.shortId }, { name: "Other" }] } });
    const list = await new BrowserConnectionManager(env({ webBluetooth: true }), storage).list();
    expect(list).toHaveLength(1); // only the remembered robot, offline
    expect(list[0].id).toBe(fake.id);
    expect(list[0].transports.bluetooth).toBeUndefined();
    expect(list[0].transports.usb?.available).toBe(false);
  });
});

describe("identifyPorts (#85)", () => {
  /** Hands out the fake robot's transport for each port object. */
  function setup(robots: Map<object, FakeRobot>, openLog: object[] = []) {
    return async (port: object) => {
      openLog.push(port);
      const r = robots.get(port);
      if (!r) throw new Error("port busy in another tab");
      await r.transport.open();
      return r.transport;
    };
  }

  it("lists an idle port under the right remembered robot (two remembered USB robots) and closes the probe", async () => {
    const a = new FakeRobot({ kind: "usb" });
    const b = new FakeRobot({ id: "bbbbbbbbbbbbbbbb", kind: "usb" });
    const storage = memoryStorage();
    await rememberRobots(storage, [a, b]);
    const port = await fakePort();
    stubPorts([port]);
    const mgr = new BrowserConnectionManager(env({ webSerial: true }), storage, { openUsbPort: setup(new Map([[port, a]])) });
    const events: string[] = [];
    mgr.subscribe((e) => events.push(e.type));

    await mgr.identifyPorts();
    const list = await mgr.list();
    expect(list).toHaveLength(2);
    expect(list.find((s) => s.id === a.id)?.transports.usb).toEqual({ available: true, detail: "USB port 1" });
    expect(list.find((s) => s.id === b.id)?.transports.usb?.available).toBe(false);
    expect(a.transport.isOpen).toBe(false);
    expect(events).toContain("changed");
  });

  it("lists a port that does not show the prompt as running, without sending Ctrl-C", async () => {
    const busy = new FakeRobot({ kind: "usb" });
    // A running program prints its own output instead of the prompt.
    const written: Uint8Array[] = [];
    const t = busy.transport;
    const origWrite = t.write.bind(t);
    t.write = async (d: Uint8Array) => {
      written.push(d);
      await origWrite(d);
      t.deliver(new TextEncoder().encode("tick\r\n"));
    };
    vi.spyOn(busy, "receive").mockImplementation(() => undefined); // the program ignores input
    const port = await fakePort();
    stubPorts([port]);
    const mgr = new BrowserConnectionManager(env({ webSerial: true }), memoryStorage(), { openUsbPort: setup(new Map([[port, busy]])) });

    await mgr.identifyPorts();
    const list = await mgr.list();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: null, name: null, shortId: null, running: true });
    expect(list[0].transports.usb?.available).toBe(true);
    expect(written.every((d) => !d.includes(0x03))).toBe(true);
    expect(t.isOpen).toBe(false);
  });

  it("lists a port whose open throws as unidentified with portBusy true and emits changed", async () => {
    const port = await fakePort();
    stubPorts([port]);
    const mgr = new BrowserConnectionManager(env({ webSerial: true }), memoryStorage(), { openUsbPort: setup(new Map()) });
    const events: string[] = [];
    mgr.subscribe((e) => events.push(e.type));
    await mgr.identifyPorts();
    const list = await mgr.list();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: null, running: null, portBusy: true });
    expect(events).toContain("changed");
  });

  it("runs once at a time: a second call does not open the port twice", async () => {
    const a = new FakeRobot({ kind: "usb" });
    const port = await fakePort();
    stubPorts([port]);
    const opens: object[] = [];
    const mgr = new BrowserConnectionManager(env({ webSerial: true }), memoryStorage(), { openUsbPort: setup(new Map([[port, a]]), opens) });
    const first = mgr.identifyPorts();
    const second = mgr.identifyPorts();
    expect(second).toBe(first);
    await Promise.all([first, second]);
    expect(opens).toHaveLength(1);
    await mgr.identifyPorts(); // identified already: not probed again
    expect(opens).toHaveLength(1);
  });

  it("list() starts a background probe and reports checking: true until the probe finishes (#103)", async () => {
    const a = new FakeRobot({ kind: "usb" });
    const port = await fakePort();
    stubPorts([port]);
    const opens: object[] = [];
    const mgr = new BrowserConnectionManager(env({ webSerial: true }), memoryStorage(), { openUsbPort: setup(new Map([[port, a]]), opens) });
    const events: string[] = [];
    mgr.subscribe((e) => events.push(e.type));
    const initial = await mgr.list();
    expect(initial[0]).toMatchObject({ id: null, checking: true });
    await mgr.identifyPorts(); // joins the running probe
    expect(opens).toHaveLength(1);
    const after = await mgr.list();
    expect(after[0].id).toBe(a.id);
    expect(after[0].checking).toBeUndefined();
    expect(events.filter((e) => e === "changed").length).toBeGreaterThanOrEqual(2);
    await mgr.closeAll();
  });

  it("identifies a slow port that answers on the second \\r retry (#103)", async () => {
    const a = new FakeRobot({ kind: "usb" });
    const t = a.transport;
    const origWrite = t.write.bind(t);
    let writes = 0;
    t.write = async (d: Uint8Array) => {
      if (writes === 0 && d.length === 1 && d[0] === 0x0d) {
        writes++;
        return; // swallow the first \r so only the retry gets >>>
      }
      writes++;
      await origWrite(d);
    };
    const port = await fakePort();
    stubPorts([port]);
    const mgr = new BrowserConnectionManager(env({ webSerial: true }), memoryStorage(), { openUsbPort: setup(new Map([[port, a]])) });
    await mgr.identifyPorts();
    const list = await mgr.list();
    expect(list[0].id).toBe(a.id);
    expect(list[0].running).toBeNull();
  });

  it("re-probes busy/failed ports after the retry window while subscribed (#103)", async () => {
    vi.useFakeTimers();
    try {
      const a = new FakeRobot({ kind: "usb" });
      const port = await fakePort();
      stubPorts([port]);
      let held = true;
      const mgr = new BrowserConnectionManager(env({ webSerial: true }), memoryStorage(), {
        openUsbPort: async () => {
          if (held) throw new Error("port busy");
          await a.transport.open();
          return a.transport;
        },
      });
      const changed = vi.fn();
      const unsub = mgr.subscribe(changed);
      await mgr.identifyPorts();
      expect((await mgr.list())[0].portBusy).toBe(true);

      held = false;
      await vi.advanceTimersByTimeAsync(10_500);
      await mgr.identifyPorts();
      expect((await mgr.list())[0].id).toBe(a.id);
      unsub();
      await mgr.closeAll();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps checking: true and retries every 2 s while a booting port is silent, then identifies once >>> arrives (#108)", async () => {
    vi.useFakeTimers();
    try {
      const a = new FakeRobot({ kind: "usb" });
      const t = a.transport;
      const origWrite = t.write.bind(t);
      let booting = true;
      t.write = async (d: Uint8Array) => {
        if (booting) return;
        await origWrite(d);
      };
      const port = await fakePort();
      stubPorts([port]);
      const mgr = new BrowserConnectionManager(env({ webSerial: true }), memoryStorage(), { openUsbPort: setup(new Map([[port, a]])) });
      const unsub = mgr.subscribe(() => undefined);

      // Start probing during silent /boot.py: stays checking (not "running a program").
      const p = mgr.identifyPorts();
      await vi.advanceTimersByTimeAsync(700);
      await p;
      expect((await mgr.list())[0]).toMatchObject({ id: null, checking: true, running: null });

      // Boot finishes: the 2 s fast retry identifies it without waiting 10 s.
      booting = false;
      await vi.advanceTimersByTimeAsync(2100);
      await mgr.identifyPorts();
      expect((await mgr.list())[0].id).toBe(a.id);
      unsub();
      await mgr.closeAll();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("forget / rememberedRobot", () => {
  it("removes a remembered robot from storage and from list()", async () => {
    const a = new FakeRobot({ kind: "usb" });
    const storage = memoryStorage();
    await rememberRobots(storage, [a]);
    const mgr = new BrowserConnectionManager(env(), storage);
    expect(mgr.rememberedRobot(a.id)).toMatchObject({ id: a.id, shortId: a.shortId, lastTransport: "usb" });
    expect(await mgr.list()).toHaveLength(1);
    const changed = vi.fn();
    mgr.subscribe(changed);
    mgr.forget(a.id);
    expect(changed).toHaveBeenCalled();
    expect(mgr.rememberedRobot(a.id)).toBeNull();
    expect(await mgr.list()).toHaveLength(0);
  });
});

describe("connect", () => {
  let a: FakeRobot;
  let mgr: BrowserConnectionManager;
  beforeEach(() => {
    a = new FakeRobot({ kind: "usb" });
  });

  it("connects, lists the link and reports the session", async () => {
    mgr = new BrowserConnectionManager(env(), memoryStorage(), { createTransport: opened(a) });
    const session = await mgr.connect(summaryOf(), "usb");
    expect(mgr.session(a.id)).toBe(session);
    const list = await mgr.list();
    expect(list[0].connection).toMatchObject({ transport: "usb", state: "connected" });
    await mgr.closeAll();
  });

  it("reuses the live session when the same robot is connected again over the same transport (#61)", async () => {
    const create = vi.fn(opened(a));
    mgr = new BrowserConnectionManager(env(), memoryStorage(), { createTransport: create });
    const first = await mgr.connect(summaryOf({ id: a.id }), "usb");
    const again = await mgr.connect(summaryOf({ id: a.id }), "usb");
    expect(again).toBe(first);
    expect(create).toHaveBeenCalledTimes(1);
    await mgr.closeAll();
  });

  it("closes the old session only after the new info() matches", async () => {
    const usb = a;
    const ble = new FakeRobot({ id: a.id, kind: "bluetooth" });
    const robots = [usb, ble];
    mgr = new BrowserConnectionManager(env(), memoryStorage(), { createTransport: () => opened(robots.shift()!)() });
    const first = await mgr.connect(summaryOf(), "usb");
    const closed = vi.fn();
    first.onClose(closed);
    const second = await mgr.connect(summaryOf({ id: a.id }), "bluetooth");
    expect(second).not.toBe(first);
    expect(closed).toHaveBeenCalled();
    expect(mgr.session(a.id)).toBe(second);
    await mgr.closeAll();
  });

  it("keeps the old session when the new link is a different robot", async () => {
    const other = new FakeRobot({ id: "aaaaaaaaaaaaaaaa", kind: "bluetooth" });
    const robots = [a, other];
    mgr = new BrowserConnectionManager(env(), memoryStorage(), { createTransport: () => opened(robots.shift()!)() });
    const first = await mgr.connect(summaryOf(), "usb");
    await expect(mgr.connect(summaryOf({ id: a.id }), "bluetooth")).rejects.toBeInstanceOf(RobotMismatchError);
    expect(mgr.session(a.id)).toBe(first);
    expect(first.state).not.toBe("disconnected");
    await mgr.closeAll();
  });
});

describe("reconnect (#119)", () => {
  it("uses the given transport instead of the last link's kind", async () => {
    // The robot is first linked over Wi-Fi; reconnect(..., "usb") must open USB.
    const wifi = new FakeRobot({ kind: "wifi" });
    const usb = new FakeRobot({ id: wifi.id, kind: "usb" });
    const robots = [wifi, usb];
    const kinds: string[] = [];
    const mgr = new BrowserConnectionManager(env(), memoryStorage(), {
      createTransport: (_summary, kind) => {
        kinds.push(kind);
        return opened(robots.shift()!)();
      },
    });
    await mgr.connect(summaryOf({ id: wifi.id, transports: { wifi: { available: true, detail: "10.0.0.5" } }, best: "wifi" }), "wifi");
    await mgr.reconnect(wifi.id, 5000, "usb");
    expect(kinds[kinds.length - 1]).toBe("usb");
    await mgr.closeAll();
  });
});

describe("refreshInfo after a rename", () => {
  it("updates the listed name and fires a changed event", async () => {
    const a = new FakeRobot({ kind: "usb" });
    a.writeFile("/lib/xrpcode/config.json", JSON.stringify({ name: "alice" }));
    const mgr = new BrowserConnectionManager(env(), memoryStorage(), { createTransport: opened(a) });
    const session = await mgr.connect(summaryOf(), "usb");
    expect((await mgr.list())[0].name).toBe("alice");
    const events: string[] = [];
    mgr.subscribe((e) => events.push(e.type));
    // The robot is renamed (what setName writes), then the tab re-reads the info.
    a.writeFile("/lib/xrpcode/config.json", JSON.stringify({ name: "bob" }));
    await session.refreshInfo();
    expect((await mgr.list())[0].name).toBe("bob");
    expect(events).toContain("changed");
    await mgr.closeAll();
  });
});

describe("Controller lease (#131)", () => {
  it("claims before info(); a granted claim is controller and the summary mirrors it", async () => {
    const fake = new FakeRobot({ kind: "usb" });
    const mgr = new BrowserConnectionManager(env(), memoryStorage(), { createTransport: opened(fake) });
    const session = await mgr.connect(summaryOf(), "usb");
    expect(session.control.state).toBe("controller");
    expect(fake.lease?.transport).toBe("usb");
    expect((await mgr.list())[0].control).toEqual({ state: "controller", holder: null, reason: null });
    await mgr.closeAll();
  });

  it("a busy claim connects read-only; takeOver makes it controller and updates the summary", async () => {
    const fake = new FakeRobot({ kind: "usb" });
    fake.lease = { clientId: "someone-else", transport: "wifi" };
    const mgr = new BrowserConnectionManager(env(), memoryStorage(), { createTransport: opened(fake) });
    const events: string[] = [];
    mgr.subscribe((e) => events.push(e.type));
    const session = await mgr.connect(summaryOf(), "usb");
    expect(session.control).toEqual({ state: "read_only", holder: "wifi", reason: "busy" });
    expect((await mgr.list())[0].control?.state).toBe("read_only");

    const control = await mgr.takeOver((await mgr.list())[0].id!);
    expect(control.state).toBe("controller");
    expect((await mgr.list())[0].control?.state).toBe("controller");
    expect(events).toContain("changed");
    await mgr.closeAll();
  });

  it("connect(summary, {takeover: true}) on a read-only link claims instead of reopening", async () => {
    const fake = new FakeRobot({ kind: "usb" });
    fake.lease = { clientId: "someone-else", transport: "bluetooth" };
    const createTransport = vi.fn(opened(fake));
    const mgr = new BrowserConnectionManager(env(), memoryStorage(), { createTransport });
    const first = await mgr.connect(summaryOf(), "usb");
    const summary = (await mgr.list())[0];
    const again = await mgr.connect(summary, "usb", { takeover: true });
    expect(again).toBe(first);
    expect(createTransport).toHaveBeenCalledTimes(1);
    expect(first.control.state).toBe("controller");
    await mgr.closeAll();
  });

  /** A fake robot whose program was started by another manager (same storage = same client id). */
  async function runningRobot() {
    const fake = new FakeRobot({ kind: "usb" });
    const storage = memoryStorage();
    const owner = new BrowserConnectionManager(env(), storage, { createTransport: opened(fake) });
    const ownerSession = await owner.connect(summaryOf(), "usb");
    fake.setProgram("/loop.py", FakeRobot.programLoop({ intervalMs: 10 }));
    let out = "";
    const run = ownerSession.run("/loop.py", (d) => (out += Buffer.from(d).toString()));
    await vi.waitFor(() => expect(out).toContain("tick 1"));
    return { fake, storage, id: (await owner.list())[0].id!, ownerSession, run };
  }

  it("a running program on an unknown robot throws RobotBusyError", async () => {
    const { fake } = await runningRobot();
    const unknown = new BrowserConnectionManager(env(), memoryStorage(), { createTransport: async () => fake.transport });
    await expect(unknown.connect(summaryOf(), "usb")).rejects.toBeInstanceOf(RobotBusyError);
  });

  it("a running program on a known robot stays connected read-only, without info()", async () => {
    const { fake, storage, id, ownerSession, run } = await runningRobot();
    const known = new BrowserConnectionManager(env(), storage, { createTransport: async () => fake.transport });
    const kept = await known.connect(summaryOf({ id }), "usb");
    expect(kept.control).toEqual({ state: "read_only", holder: null, reason: "running" });
    expect((await known.list())[0].id).toBe(id);
    await ownerSession.stop();
    await run;
  });

  it("an unknown transport kind of takeOver on an unconnected robot rejects", async () => {
    const mgr = new BrowserConnectionManager(env(), memoryStorage());
    await expect(mgr.takeOver("nope")).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("openRobotPage", () => {
  it("opens http://<ip>/ for an IP and http://<name>.local/ for a name", () => {
    const navigate = vi.fn();
    const mgr = new BrowserConnectionManager(env(), memoryStorage(), { navigate });
    mgr.openRobotPage("10.49.242.25");
    expect(navigate).toHaveBeenLastCalledWith("http://10.49.242.25/");
    mgr.openRobotPage("Alice Bot");
    expect(navigate).toHaveBeenLastCalledWith("http://alice-bot.local/");
    expect(mgr.recentRobotPages()).toEqual(["alice-bot", "10.49.242.25"]);
  });

  it("uses remembered lastIp when opening by robot name (#124)", () => {
    const navigate = vi.fn();
    const storage = memoryStorage();
    storage.setItem(
      "xrpcode.knownRobots",
      JSON.stringify([{ id: "id1", shortId: "1234", name: "Alice Bot", model: "XRP", lastTransport: "wifi", lastIp: "10.0.0.42", lastSeen: 1 }]),
    );
    const mgr = new BrowserConnectionManager(env(), storage, { navigate });
    mgr.openRobotPage("Alice Bot");
    expect(navigate).toHaveBeenLastCalledWith("http://10.0.0.42/");
  });

  it("caps the recent list at 10, newest first", () => {
    const mgr = new BrowserConnectionManager(env(), memoryStorage(), { navigate: vi.fn() });
    for (let i = 1; i <= 12; i++) mgr.openRobotPage(`10.0.0.${i}`);
    const recent = mgr.recentRobotPages();
    expect(recent).toHaveLength(10);
    expect(recent[0]).toBe("10.0.0.12");
    mgr.openRobotPage("10.0.0.5"); // re-opening moves it to the front without duplicating
    expect(mgr.recentRobotPages()[0]).toBe("10.0.0.5");
    expect(new Set(mgr.recentRobotPages()).size).toBe(10);
  });

  it("remembers Wi-Fi-opened robots and lists them in My robots (#130)", async () => {
    const mgr = new BrowserConnectionManager(env(), memoryStorage(), { navigate: vi.fn() });
    const events: string[] = [];
    mgr.subscribe((e) => events.push(e.type));
    mgr.rememberWifiRobot({ id: "bd545c596a4d500a", name: "alice", model: "XRP", lastIp: "10.0.0.42" });
    expect(events).toContain("changed");
    expect(mgr.rememberedRobot("bd545c596a4d500a")).toMatchObject({
      shortId: "d500a",
      name: "alice",
      lastTransport: "wifi",
      lastIp: "10.0.0.42",
    });
    const list = await mgr.list();
    expect(list.find((r) => r.id === "bd545c596a4d500a")).toMatchObject({ name: "alice", lastTransport: "wifi" });
  });
});

describe("WebSerialTransport.open (#102)", () => {
  it("maps NetworkError / 'Failed to open serial port' to RobotError('port_busy')", async () => {
    const { WebSerialTransport } = await import("@/connection/transports/webserial");
    const { RobotError } = await import("@xrpcode/core");
    const err = new DOMException("Failed to execute 'open' on 'SerialPort': Failed to open serial port.", "NetworkError");
    const t = new WebSerialTransport({
      readable: null,
      writable: null,
      open: async () => {
        throw err;
      },
      close: async () => undefined,
      getInfo: () => ({}),
    });
    await expect(t.open()).rejects.toMatchObject({ name: "RobotError", code: "port_busy" });
    await expect(t.open()).rejects.toBeInstanceOf(RobotError);
  });
});
