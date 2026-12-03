// WebBluetoothTransport with a mocked BluetoothDevice (specs/connection.md).
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { NUS, XPP } from "@xrpcode/core";
import { describe, expect, it } from "vitest";
import { WebBluetoothTransport, type BluetoothDeviceLike } from "@/connection/transports/webbluetooth";

/** A characteristic that records writes and lets the test fire notifications. */
function makeChar(opts: { writeDelayMs?: number; onWrite?: (v: Uint8Array) => void } = {}) {
  const handlers: ((ev: unknown) => void)[] = [];
  const c = {
    value: null as DataView | null,
    writes: [] as Uint8Array[],
    inFlight: 0,
    maxInFlight: 0,
    addEventListener: (_t: string, cb: (ev: unknown) => void) => void handlers.push(cb),
    removeEventListener: () => undefined,
    startNotifications: async () => undefined,
    writeValueWithResponse: async (v: BufferSource) => {
      c.inFlight++;
      c.maxInFlight = Math.max(c.maxInFlight, c.inFlight);
      const bytes = new Uint8Array(v as ArrayBuffer | Uint8Array).slice();
      if (opts.writeDelayMs) await new Promise((r) => setTimeout(r, opts.writeDelayMs));
      c.writes.push(bytes);
      c.inFlight--;
      opts.onWrite?.(bytes);
    },
    notify(view: DataView) {
      c.value = view;
      for (const h of handlers) h({ target: c });
    },
  };
  return c;
}

function makeDevice(chars: Record<string, ReturnType<typeof makeChar>>) {
  const disc: (() => void)[] = [];
  let connected = false;
  const server = {
    get connected() {
      return connected;
    },
    connect: async () => {
      connected = true;
      return server;
    },
    disconnect: () => {
      connected = false;
    },
    getPrimaryService: async () => ({ getCharacteristic: async (uuid: string) => chars[uuid] }),
  };
  const device = {
    name: "XRP-0c85e",
    gatt: server,
    addEventListener: (_t: string, cb: () => void) => void disc.push(cb),
    removeEventListener: () => undefined,
  } as unknown as BluetoothDeviceLike;
  return { device, fireDisconnect: () => { connected = false; disc.forEach((cb) => cb()); } };
}

const STOP = "##XRPSTOP" + "##";

describe("WebBluetoothTransport", () => {
  it("delivers two notifications that arrive back to back as two separate copies (B6)", async () => {
    const rx = makeChar();
    const tx = makeChar();
    const { device } = makeDevice({ [NUS.rx]: rx, [NUS.tx]: tx, [XPP.rx]: makeChar(), [XPP.tx]: makeChar() });
    const t = new WebBluetoothTransport(device);
    await t.open();
    const got: number[][] = [];
    t.onData((d) => got.push([...d]));

    // The browser reuses one buffer for consecutive notifications.
    const buf = new Uint8Array([1, 2, 3]);
    tx.notify(new DataView(buf.buffer));
    buf.set([4, 5, 6]);
    tx.notify(new DataView(buf.buffer));
    expect(got).toEqual([[1, 2, 3], [4, 5, 6]]);
  });

  it("never writes concurrently", async () => {
    const rx = makeChar({ writeDelayMs: 20 });
    const { device } = makeDevice({ [NUS.rx]: rx, [NUS.tx]: makeChar(), [XPP.rx]: makeChar(), [XPP.tx]: makeChar() });
    const t = new WebBluetoothTransport(device);
    await t.open();
    await Promise.all([t.write(new Uint8Array(450)), t.write(new Uint8Array(250))]);
    expect(rx.maxInFlight).toBe(1);
    expect(rx.writes.map((w) => w.length)).toEqual([200, 200, 50, 200, 50]);
  });

  it("does not contain the full stop marker in its source", () => {
    const dir = path.join(__dirname, "../../../web/src/connection/transports");
    for (const f of ["webbluetooth.ts", "ble.ts"]) {
      const file = path.join(dir, f);
      if (existsSync(file)) expect(readFileSync(file, "utf8")).not.toContain(STOP);
    }
  });

  it("stopByReset sends the stop message, closes with reset once and reconnects", async () => {
    let fire: () => void = () => undefined;
    const rx = makeChar({ onWrite: (v) => new TextDecoder().decode(v) === STOP && setTimeout(() => fire(), 10) });
    const { device, fireDisconnect } = makeDevice({ [NUS.rx]: rx, [NUS.tx]: makeChar(), [XPP.rx]: makeChar(), [XPP.tx]: makeChar() });
    fire = fireDisconnect;
    const t = new WebBluetoothTransport(device);
    await t.open();
    const reasons: string[] = [];
    t.onClose((r) => reasons.push(r.code));

    await t.stopByReset();
    expect(reasons).toEqual(["reset"]);
    expect(t.isOpen).toBe(true);
    expect(rx.writes.map((w) => new TextDecoder().decode(w))).toContain(STOP);
  }, 15000);
});
