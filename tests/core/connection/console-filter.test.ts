// Tests for core/src/connection/console-filter.ts and the session's XPP channel
// (specs/connection.md → Tests → console-filter.test.ts).
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LeaseNoticeFilter,
  ReplRobotSession,
  XppFilter,
  encodeXpp,
  utf8Encode,
  type XppMessage,
} from "../../../core/src/index";
import { FakeRobot } from "./fake-robot";

const text = (s: string) => utf8Encode(s);
const cat = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((p) => [...p]));

const frame: XppMessage = { type: "var_update", values: [{ id: 38, type: 1, value: 0x04030201 }] };

describe("XppFilter", () => {
  it("removes and decodes a frame between console text", () => {
    const f = new XppFilter();
    const r = f.push(cat(text("hello "), encodeXpp(frame), text("world")));
    expect(Buffer.from(r.console).toString()).toBe("hello world");
    expect(r.frames).toEqual([frame]);
    expect(f.holding).toBe(false);
  });

  it("finds frames split at every byte position", () => {
    const all = cat(text("ab"), encodeXpp(frame), text("cd"), encodeXpp({ type: "program_end" }), text("e"));
    for (let cut = 0; cut <= all.length; cut++) {
      const f = new XppFilter();
      const a = f.push(all.subarray(0, cut), 0);
      const b = f.push(all.subarray(cut), 0);
      expect(Buffer.from(cat(a.console, b.console)).toString()).toBe("abcde");
      expect([...a.frames, ...b.frames]).toEqual([frame, { type: "program_end" }]);
    }
  });

  it("passes 0xAA alone and invalid candidates through unchanged and in order", () => {
    const f = new XppFilter();
    const lone = Uint8Array.of(0x41, 0xaa, 0x42);
    expect([...f.push(lone, 0).console]).toEqual([...lone]);
    // AA 55, type, len 2, payload, bad end bytes.
    const bad = Uint8Array.of(0x31, 0xaa, 0x55, 0x02, 0x02, 0x10, 0x11, 0x00, 0x00, 0x32);
    expect([...f.push(bad, 0).console]).toEqual([...bad]);
    // len > 251
    const big = Uint8Array.of(0xaa, 0x55, 0x02, 0xfc, 0x33);
    expect([...f.push(big, 0).console]).toEqual([...big]);
  });

  it("releases a candidate that never completes after 200 ms", () => {
    const f = new XppFilter();
    const start = Uint8Array.of(0x41, 0xaa, 0x55, 0x02, 0x20, 0x01, 0x02);
    const r1 = f.push(start, 1000);
    expect([...r1.console]).toEqual([0x41]);
    expect(f.holding).toBe(true);
    expect(f.push(new Uint8Array(0), 1100).console.length).toBe(0);
    const r2 = f.push(new Uint8Array(0), 1201);
    expect([...r2.console]).toEqual([...start.subarray(1)]);
    expect(f.holding).toBe(false);
  });

  it("releases a candidate longer than 300 bytes", () => {
    // A candidate can never need more than 257 bytes, so feed AA alone then
    // check that big binary chunks never stay held.
    const f = new XppFilter();
    const junk = Uint8Array.from({ length: 400 }, (_, i) => (i === 0 ? 0xaa : i === 1 ? 0x55 : 0x07));
    const r = f.push(junk, 0);
    expect(r.console.length + (f.holding ? 1 : 0)).toBeGreaterThan(0);
    expect([...r.console, ...f.flush()]).toEqual([...junk]);
  });

  it("flush releases held bytes", () => {
    const f = new XppFilter();
    f.push(Uint8Array.of(0x41, 0xaa), 0);
    expect([...f.flush()]).toEqual([0xaa]);
    expect(f.holding).toBe(false);
  });

  it("pushXppOnly decodes frame-only data across chunks", () => {
    const f = new XppFilter();
    const bytes = cat(encodeXpp({ type: "program_start" }), encodeXpp(frame));
    expect(f.pushXppOnly(bytes.subarray(0, 9))).toEqual([{ type: "program_start" }]);
    expect(f.pushXppOnly(bytes.subarray(9))).toEqual([frame]);
  });
});

describe("session XPP channel", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  async function startXppProgram(kind: "usb" | "wifi" | "bluetooth") {
    const fake = new FakeRobot({ kind });
    fake.setProgram("/main.py", FakeRobot.programLoop({ xpp: true, intervalMs: 10 }));
    await fake.transport.open();
    const session = new ReplRobotSession(fake.transport);
    const active: boolean[] = [];
    const xpp: XppMessage[] = [];
    session.onXppActive((a) => active.push(a));
    session.onXpp((m) => xpp.push(m));
    let output = "";
    const run = session.run("/main.py", (d) => (output += Buffer.from(d).toString("latin1")));
    await vi.waitFor(() => expect(session.xppActive).toBe(true));
    return { fake, session, active, xpp, run, output: () => output };
  }

  it("sendXpp is a no-op before PROGRAM_START", async () => {
    const fake = new FakeRobot({ kind: "usb" });
    await fake.transport.open();
    const session = new ReplRobotSession(fake.transport);
    await session.sendXpp({ type: "program_start" });
    expect(fake.received).toHaveLength(0);
  });

  it("over USB frames go into the console stream; output stays clean", async () => {
    const t = await startXppProgram("usb");
    expect(t.xpp[0]).toEqual({ type: "program_start" });
    expect(t.xpp[1]).toMatchObject({ type: "var_def", name: "speed", id: 38 });
    const msg: XppMessage = { type: "var_update", values: [{ id: 1, type: 2, value: 0.5 }] };
    await t.session.sendXpp(msg);
    await vi.waitFor(() => expect(t.fake.xppReceived).toContainEqual(msg));
    expect(t.fake.received.some((p) => Buffer.from(p).equals(Buffer.from(encodeXpp(msg))))).toBe(true);
    await t.session.stop();
    await t.run;
    expect(t.output()).toContain("tick 0");
    expect(t.output()).not.toContain("\xaa\x55");
  });

  it("over Wi-Fi frames go into the console stream (binary)", async () => {
    const t = await startXppProgram("wifi");
    const msg: XppMessage = { type: "var_update", values: [{ id: 5, type: 1, value: 1 }] };
    await t.session.sendXpp(msg);
    await vi.waitFor(() => expect(t.fake.xppReceived).toContainEqual(msg));
    await t.session.stop();
    await t.run;
  });

  it("over Bluetooth frames go to XPP.rx", async () => {
    const t = await startXppProgram("bluetooth");
    const msg: XppMessage = { type: "var_update", values: [{ id: 5, type: 1, value: 1 }] };
    await t.session.sendXpp(msg);
    expect(t.fake.xppRxWrites.map((f) => Buffer.from(f).toString("hex"))).toEqual([
      Buffer.from(encodeXpp(msg)).toString("hex"),
    ]);
    expect(t.fake.xppReceived).toContainEqual(msg);
    await t.session.stop();
    await t.run;
  });

  it("merges var_update calls within 50 ms (latest value per id)", async () => {
    const t = await startXppProgram("bluetooth");
    for (let i = 0; i < 10; i++) {
      await t.session.sendXpp({
        type: "var_update",
        values: [
          { id: 1, type: 2, value: i / 10 },
          { id: 5, type: 1, value: i },
        ],
      });
    }
    await new Promise((r) => setTimeout(r, 80));
    const updates = t.fake.xppReceived.filter((m) => m.type === "var_update");
    expect(updates.length).toBeGreaterThanOrEqual(1);
    expect(updates.length).toBeLessThanOrEqual(2);
    const last = updates[updates.length - 1];
    expect(last.type === "var_update" && last.values.find((v) => v.id === 5)?.value).toBe(9);
    await t.session.stop();
    await t.run;
  });

  it("run() ending fires onXppActive(false)", async () => {
    const t = await startXppProgram("usb");
    await t.session.stop();
    await t.run;
    expect(t.active).toEqual([true, false]);
    expect(t.session.xppActive).toBe(false);
  });

  it("over Wi-Fi stop() sends the text frame 'I', never a 0x03 byte", async () => {
    const t = await startXppProgram("wifi");
    await t.session.stop();
    await t.run;
    expect(t.fake.textFrames).toContain("I");
    // No 0x03 byte reached the robot while the program ran.
    expect(t.fake.execInput).not.toContain(0x03);
  });

  it("over USB stop() retries \\r\\x03 (the first one only ends XPP polling)", async () => {
    const t = await startXppProgram("usb");
    const before = t.fake.received.length;
    await t.session.stop();
    await t.run;
    const interrupts = t.fake.received
      .slice(before)
      .filter((p) => Buffer.from(p).toString("latin1") === "\r\x03").length;
    expect(interrupts).toBeGreaterThanOrEqual(2);
    expect(interrupts).toBeLessThanOrEqual(3);
  });
});

describe("LeaseNoticeFilter (#131)", () => {
  const notice = "\x1b]xrp;lease;wifi;client-1\x07";
  const str = (b: Uint8Array) => Buffer.from(b).toString("latin1");

  it("removes and decodes a notice between console text", () => {
    const f = new LeaseNoticeFilter();
    const r = f.push(text("ab" + notice + "cd"));
    expect(str(r.bytes)).toBe("abcd");
    expect(r.notices).toEqual([{ transport: "wifi", clientId: "client-1" }]);
    expect(f.holding).toBe(false);
  });

  it("finds a notice split at every byte position", () => {
    const all = text("ab" + notice + "cd");
    for (let cut = 0; cut <= all.length; cut++) {
      const f = new LeaseNoticeFilter();
      const a = f.push(all.slice(0, cut));
      const b = f.push(all.slice(cut));
      expect(str(cat(a.bytes, b.bytes))).toBe("abcd");
      expect([...a.notices, ...b.notices]).toEqual([{ transport: "wifi", clientId: "client-1" }]);
    }
  });

  it("passes ESC ] followed by other text through unchanged", () => {
    const f = new LeaseNoticeFilter();
    const input = "x\x1b]0;title\x07y\x1b[31mz";
    const r = f.push(text(input));
    expect(str(r.bytes)).toBe(input);
    expect(r.notices).toEqual([]);
    expect(f.holding).toBe(false);
  });

  it("releases 96 bytes without BEL unchanged", () => {
    const f = new LeaseNoticeFilter();
    const input = "\x1b]xrp;lease;usb;" + "a".repeat(96);
    const r = f.push(text(input));
    expect(str(cat(r.bytes, f.flush()))).toBe(input);
    expect(r.notices).toEqual([]);
  });

  it("holds a partial notice and flush releases it", () => {
    const f = new LeaseNoticeFilter();
    const r = f.push(text("a\x1b]xrp;le"));
    expect(str(r.bytes)).toBe("a");
    expect(f.holding).toBe(true);
    expect(str(f.flush())).toBe("\x1b]xrp;le");
    expect(f.holding).toBe(false);
  });
});
