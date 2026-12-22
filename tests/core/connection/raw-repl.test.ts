// Tests for core/src/connection/raw-repl.ts (specs/connection.md → Tests → raw-repl.test.ts).
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  RawRepl,
  ReplProtocolError,
  RobotTimeoutError,
  XppFilter,
  encodeXpp,
  printable,
  utf8Encode,
} from "../../../core/src/index";
import { FAKE_FRIENDLY_BANNER, FakeRobot } from "./fake-robot";

async function setup(opts: ConstructorParameters<typeof FakeRobot>[0] = {}) {
  const fake = new FakeRobot(opts);
  await fake.transport.open();
  const repl = new RawRepl(fake.transport);
  return { fake, repl };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("RawRepl.enter", () => {
  it("enters raw mode against FakeRobot", async () => {
    const { repl } = await setup();
    await repl.enter();
    expect(repl.inRawMode).toBe(true);
    await repl.exit();
    expect(repl.inRawMode).toBe(false);
  });

  it("retries when the first banner is missing", async () => {
    vi.useFakeTimers();
    const { fake, repl } = await setup({ missBanners: 1 });
    const p = repl.enter();
    await vi.advanceTimersByTimeAsync(2500);
    await p;
    expect(repl.inRawMode).toBe(true);
    // The retry wrote a fresh \r\x03\x03\x01.
    expect(fake.received.some((b) => Buffer.from(b).toString("latin1") === "\r\x03\x03\x01")).toBe(true);
  });

  it("throws ReplProtocolError after the retries", async () => {
    vi.useFakeTimers();
    const { repl } = await setup({ missBanners: 100 });
    const p = repl.enter();
    const check = expect(p).rejects.toBeInstanceOf(ReplProtocolError);
    await vi.advanceTimersByTimeAsync(20000);
    await check;
    expect(repl.inRawMode).toBe(false);
  });
});

describe("RawRepl.exec", () => {
  it("returns stdout of print(1)", async () => {
    const { repl } = await setup();
    await repl.enter();
    expect(await repl.exec("print(1)")).toEqual({ stdout: "1\r\n", stderr: "" });
    await repl.exit();
  });

  it("returns the traceback in stderr for code that raises", async () => {
    const { repl } = await setup();
    await repl.enter();
    const r = await repl.exec("raise ValueError('x')");
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("Traceback (most recent call last):");
    expect(r.stderr).toContain("ValueError: x");
    await repl.exit();
  });

  it("splits writes by maxWriteChunk (the fake rejects larger pieces)", async () => {
    const { fake, repl } = await setup({ kind: "bluetooth" });
    await repl.enter();
    const long = "print('" + "x".repeat(150) + "')\n#" + "y".repeat(1000);
    const r = await repl.exec(long);
    expect(r.stdout).toBe("x".repeat(150) + "\r\n");
    expect(Math.max(...fake.received.map((b) => b.length))).toBeLessThanOrEqual(200);
    expect(fake.received.length).toBeGreaterThan(5);
    await repl.exit();
  });

  it("raises RobotTimeoutError when the robot does not answer", async () => {
    const { fake, repl } = await setup();
    await repl.enter();
    vi.useFakeTimers();
    fake.handle("hang()", (_code, ctx) => ctx.sleep(60_000));
    const p = repl.exec("hang()", 500);
    const check = expect(p).rejects.toBeInstanceOf(RobotTimeoutError);
    await vi.advanceTimersByTimeAsync(1000);
    await check;
  });

  it("raises RobotTimeoutError when OK never comes", async () => {
    const { fake, repl } = await setup();
    await repl.enter();
    vi.useFakeTimers();
    // Swallow the code: pretend the robot went silent.
    fake.transport.deliver = () => undefined;
    const p = repl.exec("print(1)");
    const check = expect(p).rejects.toBeInstanceOf(RobotTimeoutError);
    await vi.advanceTimersByTimeAsync(2500);
    await check;
  });
});

describe("RawRepl.execFollow", () => {
  it("delivers output incrementally", async () => {
    const { fake, repl } = await setup();
    fake.handle("prog()", async (_code, ctx) => {
      await FakeRobot.programPrinting(["one", "two", "three"], 50)(ctx);
    });
    await repl.enter();
    const chunks: string[] = [];
    const r = await repl.execFollow("prog()", (d) => chunks.push(Buffer.from(d).toString()));
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks.join("")).toBe("one\r\ntwo\r\nthree\r\n");
    expect(r).toEqual({ stdout: "one\r\ntwo\r\nthree\r\n", stderr: "" });
    await repl.exit();
  });
});

describe("console routing", () => {
  it("bytes outside commands go to onConsole, bytes inside commands do not", async () => {
    const { fake, repl } = await setup();
    let consoleText = "";
    repl.onConsole((d) => (consoleText += Buffer.from(d).toString()));

    await fake.transport.write(utf8Encode("print(7)\r"));
    await vi.waitFor(() => expect(consoleText).toContain("7\r\n>>> "));

    consoleText = "";
    await repl.enter();
    await repl.exec("print(12345)");
    await repl.exit();
    await new Promise((r) => setTimeout(r, 10));
    expect(consoleText).not.toContain("12345");
    expect(consoleText).not.toContain("raw REPL");
    // exit() swallows the friendly banner.
    expect(consoleText).not.toContain(FAKE_FRIENDLY_BANNER.trim());
  });
});

describe("XPP frames in command output (#198)", () => {
  /** A frame whose id byte is 0x04, the raw REPL's end marker. */
  const frame = encodeXpp({ type: "var_update", values: [{ id: 4, type: 1, value: 4 }] });

  it("are removed from exec and execFollow output, and dropped before a command", async () => {
    expect([...frame]).toContain(0x04);
    const fake = new FakeRobot();
    await fake.transport.open();
    const filter = new XppFilter();
    const repl = new RawRepl(fake.transport, {
      filter: {
        push: (data) => filter.push(data).console,
        flush: () => filter.flush(),
        get holding() {
          return filter.holding;
        },
      },
    });
    fake.handle("mixed()", (_code, ctx) => {
      ctx.write("be");
      ctx.write(frame);
      ctx.write("fore");
    });
    await repl.enter();
    expect(await repl.exec("mixed()")).toEqual({ stdout: "before", stderr: "" });
    expect(await repl.execFollow("mixed()", () => undefined)).toEqual({ stdout: "before", stderr: "" });
    filter.push(frame.slice(0, frame.length - 1)); // a frame cut off by a stopped program
    expect((await repl.exec("print(5)")).stdout).toBe("5\r\n");
    await repl.exit();
  });

  it("printable() drops control and undecodable characters", () => {
    expect(printable("\u0002\ufffdValueError: bad\u0004\r\n")).toBe("ValueError: bad");
  });
});
