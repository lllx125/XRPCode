// Tests of BleTransport against a mocked noble peripheral
// (specs/connection.md → "tests/app/connection/ble.test.ts").
import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { NUS, XPP, utf8Decode, utf8Encode } from "@xrpcode/core";
import { BleTransport, nobleUuid } from "../../../app/src/connection/transports/ble";

/** A noble characteristic: `data` events, recorded writes. */
class FakeChar extends EventEmitter {
  writes: Buffer[] = [];
  subscribed = 0;
  onWrite: ((b: Buffer) => void) | null = null;
  constructor(public uuid: string) {
    super();
  }
  async writeAsync(b: Buffer, withoutResponse: boolean) {
    expect(withoutResponse).toBe(false);
    this.writes.push(Buffer.from(b));
    this.onWrite?.(b);
  }
  async subscribeAsync() {
    this.subscribed++;
  }
}

/** A noble peripheral with the XRP's NUS + XPP characteristics. */
class FakePeripheral extends EventEmitter {
  state = "disconnected";
  address = "aa:bb:cc";
  id = "aabbcc";
  mtu: number | null = null;
  connects = 0;
  failConnects = 0;
  chars = {
    nusRx: new FakeChar(nobleUuid(NUS.rx)),
    nusTx: new FakeChar(nobleUuid(NUS.tx)),
    xppRx: new FakeChar(nobleUuid(XPP.rx)),
    xppTx: new FakeChar(nobleUuid(XPP.tx)),
  };
  async connectAsync() {
    if (this.failConnects > 0) {
      this.failConnects--;
      throw new Error("not yet");
    }
    this.connects++;
    this.state = "connected";
    this.mtu = 185;
  }
  async disconnectAsync() {
    this.drop();
  }
  cancelConnect() {}
  async discoverSomeServicesAndCharacteristicsAsync(services: string[]) {
    expect(services).toEqual([nobleUuid(NUS.service)]);
    return { services: [], characteristics: Object.values(this.chars) };
  }
  drop() {
    if (this.state !== "connected") return;
    this.state = "disconnected";
    this.emit("disconnect", 0x13);
  }
}

const open = async () => {
  const p = new FakePeripheral();
  const t = new BleTransport(p as never);
  await t.open();
  return { p, t };
};

describe("BleTransport", () => {
  it("connects, subscribes, sizes pieces by MTU and copies notifications", async () => {
    const { p, t } = await open();
    expect(p.chars.nusTx.subscribed).toBe(1);
    expect(p.chars.xppTx.subscribed).toBe(1);
    expect(t.mtu).toBe(185);
    expect(t.maxWriteChunk).toBe(182);
    expect(t.address).toBe("aa:bb:cc");
    const got: string[] = [];
    t.onData((d) => got.push(utf8Decode(d)));
    const buf = Buffer.from("hi");
    p.chars.nusTx.emit("data", buf, true);
    buf[0] = 0x58; // later changes of noble's buffer do not leak
    expect(got).toEqual(["hi"]);
    await t.write(new Uint8Array(400));
    expect(p.chars.nusRx.writes.map((w) => w.length)).toEqual([182, 182, 36]);
    const xpp: Uint8Array[] = [];
    t.onXppData((d) => xpp.push(d));
    p.chars.xppTx.emit("data", Buffer.from([0xaa, 0x55]), true);
    expect(xpp).toHaveLength(1);
    await t.writeXpp(new Uint8Array([1, 2, 3]));
    expect(p.chars.xppRx.writes).toHaveLength(1);
    await expect(t.interrupt()).rejects.toMatchObject({ code: "unsupported" });
  });

  it("an unexpected disconnect closes with device_lost", async () => {
    const { p, t } = await open();
    const reasons: string[] = [];
    t.onClose((r) => reasons.push(r.code));
    p.drop();
    expect(reasons).toEqual(["device_lost"]);
    expect(t.isOpen).toBe(false);
  });

  it("stopByReset sends the stop message, closes once with reset and reconnects without doubled listeners", async () => {
    const { p, t } = await open();
    const reasons: string[] = [];
    t.onClose((r) => reasons.push(r.code));
    const got: string[] = [];
    t.onData((d) => got.push(utf8Decode(d)));
    // The robot resets while acknowledging the stop message; the first reconnect fails.
    p.chars.nusRx.onWrite = (b) => {
      if (b.toString() === "##XRPSTOP##") setTimeout(() => p.drop(), 5);
    };
    p.failConnects = 1;
    await t.stopByReset();
    expect(p.chars.nusRx.writes.map((w) => w.toString())).toContain("##XRPSTOP##");
    expect(reasons).toEqual(["reset"]);
    expect(t.isOpen).toBe(true);
    expect(p.connects).toBe(2);
    p.chars.nusTx.emit("data", Buffer.from("x"), true);
    expect(got).toEqual(["x"]); // delivered once
    await t.write(utf8Encode("a"));
    await t.close();
    expect(reasons).toEqual(["reset", "user"]);
  });
});
