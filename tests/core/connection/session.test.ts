// Tests for core/src/connection/session.ts (specs/connection.md → Tests → session.test.ts).
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ReplRobotSession,
  RobotBusyError,
  RobotError,
  RobotMismatchError,
  SNIPPET_INFO,
  SNIPPET_LEASE_CLAIM,
  SNIPPET_LEASE_RELEASE,
  SNIPPET_RESET_BOT,
  STOPPED_BY_RESET,
  TransportClosedError,
  parseSnippetCall,
  snippetListDir,
  snippetRename,
  snippetWriteFileChunk,
  utf8Encode,
  type TransportKind,
} from "../../../core/src/index";
import { BLE_STOP_MESSAGE, FakeRobot, type FakeRobotOptions } from "./fake-robot";

async function setup(opts: FakeRobotOptions = {}, sessionOpts: { expectedId?: string; clientId?: string } = {}) {
  const fake = new FakeRobot(opts);
  await fake.transport.open();
  const session = new ReplRobotSession(fake.transport, sessionOpts);
  return { fake, session };
}

/** Starts a looping program and waits until it runs on the fake. */
async function startLoop(fake: FakeRobot, session: ReplRobotSession) {
  fake.setProgram("/loop.py", FakeRobot.programLoop({ intervalMs: 10 }));
  let output = "";
  const run = session.run("/loop.py", (d) => (output += Buffer.from(d).toString()));
  await vi.waitFor(() => expect(output).toContain("tick 1"));
  return { run, output: () => output };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("info", () => {
  it("parses the snippet JSON", async () => {
    const { fake, session } = await setup({
      files: {
        "/lib/XRPLib/version.py": "__version__ = '2.1.4'\n",
        "/lib/xrpcode/VERSION": "0.1.0\n",
        "/lib/xrpcode/config.json": JSON.stringify({ version: 1, name: "alice", wifi: { ssid: "RedRover", password: "" } }),
      },
      wifi: { connected: true, ip: "10.49.242.25" },
    });
    const info = await session.info();
    expect(info).toEqual({
      id: "bd545c596a4d500a",
      shortId: "d500a",
      name: "alice",
      model: "SparkFun XRP Controller with RP2350",
      firmware: "1.25.0-preview",
      xrplib: "2.1.4",
      service: "0.1.0",
      wifi: { configured: true, ssid: "RedRover", connected: true, ip: "10.49.242.25" },
    });
    // Cached: a second call causes no robot traffic.
    await session.info();
    expect(fake.commands.filter((c) => c === SNIPPET_INFO)).toHaveLength(1);
    await session.refreshInfo();
    expect(fake.commands.filter((c) => c === SNIPPET_INFO)).toHaveLength(2);
  });

  it("uses the default name and nulls for a bare robot", async () => {
    const { session } = await setup();
    const info = await session.info();
    expect(info.name).toBe("xrp-d500a");
    expect(info.xrplib).toBeNull();
    expect(info.service).toBeNull();
    expect(info.wifi).toEqual({ configured: false, ssid: null, connected: false, ip: null });
  });

  it("a mismatching expectedId closes the transport and throws RobotMismatchError", async () => {
    const { fake, session } = await setup({}, { expectedId: "0000000000000000" });
    await expect(session.info()).rejects.toBeInstanceOf(RobotMismatchError);
    expect(fake.transport.isOpen).toBe(false);
  });
});

describe("command queue", () => {
  it("serializes commands: two concurrent listDir calls are two enter/exec/exit sequences", async () => {
    const { fake, session } = await setup({ files: { "/a/x.py": "", "/b/y.py": "" } });
    const [a, b] = await Promise.all([session.listDir("/a"), session.listDir("/b")]);
    expect(a).toEqual([{ name: "x.py", type: "file", size: 0 }]);
    expect(b).toEqual([{ name: "y.py", type: "file", size: 0 }]);
    expect(fake.commands).toEqual([snippetListDir("/a"), snippetListDir("/b")]);
    // Control bytes in the order they reached the robot: enter (^A), exec (^D), exit (^B).
    const controls = fake.received
      .flatMap((p) => [...p])
      .filter((x) => x === 0x01 || x === 0x02 || x === 0x04)
      .map((x) => ({ 1: "A", 2: "B", 4: "D" })[x as 1 | 2 | 4])
      .join("");
    expect(controls).toBe("ADBADB");
  });

  it("lists directories with types and sizes", async () => {
    const { session } = await setup({ files: { "/main.py": "abc", "/lib/x.py": "" } });
    const entries = await session.listDir("/");
    expect(entries).toContainEqual({ name: "main.py", type: "file", size: 3 });
    expect(entries).toContainEqual({ name: "lib", type: "dir", size: 0 });
  });

  it("while run() is active, listDir throws RobotBusyError but consoleWrite works", async () => {
    const { fake, session } = await setup();
    const { run } = await startLoop(fake, session);
    expect(session.running).toBe(true);
    await expect(session.listDir("/")).rejects.toBeInstanceOf(RobotBusyError);
    await session.consoleWrite(utf8Encode("abc"));
    await vi.waitFor(() => expect(Buffer.from(fake.stdin).toString()).toBe("abc"));
    await session.stop();
    await run;
  });

  it("rejects commands after close", async () => {
    const { session } = await setup();
    await session.close();
    await expect(session.listDir("/")).rejects.toBeInstanceOf(TransportClosedError);
  });
});

describe("run and stop", () => {
  it("run() streams output and resolves when the program ends", async () => {
    const { fake, session } = await setup();
    fake.setProgram("/main.py", FakeRobot.programPrinting(["a", "b"], 5));
    const chunks: string[] = [];
    const r = await session.run("/main.py", (d) => chunks.push(Buffer.from(d).toString()));
    expect(r).toEqual({ stdout: "a\r\nb\r\n", stderr: "" });
    expect(chunks.join("")).toBe("a\r\nb\r\n");
    expect(session.running).toBe(false);
    expect(fake.resetBotCount).toBe(1); // the finally of snippetRun
  });

  it("a traceback is also passed to onOutput", async () => {
    const { session } = await setup();
    let out = "";
    const r = await session.run("/missing.py", (d) => (out += Buffer.from(d).toString()));
    expect(r.stderr).toContain("ENOENT");
    expect(out).toContain("ENOENT");
  });

  for (const kind of ["usb", "wifi"] as TransportKind[]) {
    it(`stop() on ${kind}: run() resolves within 3 s, then SNIPPET_RESET_BOT runs`, async () => {
      const { fake, session } = await setup({ kind });
      const { run } = await startLoop(fake, session);
      const started = Date.now();
      await session.stop();
      const r = await run;
      expect(Date.now() - started).toBeLessThan(3000);
      expect(r.stderr).toContain("KeyboardInterrupt");
      expect(fake.commands[fake.commands.length - 1]).toBe(SNIPPET_RESET_BOT);
      expect(session.running).toBe(false);
      // The session keeps working.
      expect(await session.listDir("/")).toEqual([]);
    });
  }

  it("stop() on Bluetooth: stopByReset, exactly the 11-byte stop message, run() resolves as reset", async () => {
    const { fake, session } = await setup({ kind: "bluetooth" });
    const closes: string[] = [];
    session.onClose((r) => closes.push(r.code));
    const { run } = await startLoop(fake, session);
    await session.stop();
    const r = await run;
    expect(r.stderr).toBe(STOPPED_BY_RESET);
    expect(fake.stopMessages).toHaveLength(1);
    expect(Buffer.from(fake.stopMessages[0]).toString()).toBe(BLE_STOP_MESSAGE);
    expect(fake.stopMessages[0].length).toBe(11);
    expect(fake.resetCount).toBe(1);
    // The session survived the reset: no close event, and commands work again.
    expect(closes).toEqual([]);
    expect(fake.transport.isOpen).toBe(true);
    expect(await session.listDir("/lib/ble")).toEqual([{ name: "isrunning", type: "file", size: 1 }]);
  });

  it("stop() is a no-op when nothing runs", async () => {
    const { fake, session } = await setup();
    await session.stop();
    expect(fake.commands).toEqual([]);
  });
});

describe("files", () => {
  const sizes = [0, 1, 10 * 1024];
  for (const kind of ["usb", "bluetooth"] as TransportKind[]) {
    for (const size of sizes) {
      it(`writeFile/readFile round trip of ${size} bytes over ${kind}`, async () => {
        const { fake, session } = await setup({ kind });
        const data = Uint8Array.from({ length: size }, (_, i) => (i * 31 + 7) & 0xff);
        const progress: number[] = [];
        await session.writeFile("/data.bin", data, (done) => progress.push(done));
        expect(progress[progress.length - 1]).toBe(size);
        // Written to path + ".tmp", then renamed.
        const writes = fake.commands.map((c) => parseSnippetCall(c)).filter((p) => p && p.args.length === 3);
        expect(writes.every((p) => p!.args[0] === "/data.bin.tmp")).toBe(true);
        expect(fake.commands[fake.commands.length - 1]).toBe(snippetRename("/data.bin.tmp", "/data.bin"));
        expect(fake.files.has("/data.bin.tmp")).toBe(false);

        const back = await session.readFile("/data.bin");
        expect(Buffer.from(back).equals(Buffer.from(data))).toBe(true);
      });
    }
  }

  it("uses the transport's chunk sizes", async () => {
    const data = new Uint8Array(3000);
    const usb = await setup({ kind: "usb" });
    await usb.session.writeFile("/f", data);
    const ble = await setup({ kind: "bluetooth" });
    await ble.session.writeFile("/f", data);
    const chunkCalls = (f: FakeRobot) => f.commands.filter((c) => c.startsWith(snippetWriteFileChunk("/", 0, "").split("\n_x")[0])).length;
    expect(chunkCalls(usb.fake)).toBe(2); // 1536-byte chunks
    expect(chunkCalls(ble.fake)).toBe(4); // 768-byte chunks
  });

  it("an interrupted upload leaves path unchanged", async () => {
    const { fake, session } = await setup({ files: { "/main.py": "old" } });
    let writes = 0;
    fake.onExec((code) => {
      if (parseSnippetCall(code)?.args[0] === "/main.py.tmp" && ++writes === 2) fake.disconnect();
    });
    await expect(session.writeFile("/main.py", new Uint8Array(5000).fill(65))).rejects.toBeInstanceOf(
      TransportClosedError,
    );
    expect(fake.readText("/main.py")).toBe("old");
  });

  it("readFile of a missing file throws not_found", async () => {
    const { session } = await setup();
    const err = await session.readFile("/nope.py").catch((e) => e);
    expect(err).toBeInstanceOf(RobotError);
    expect(err.code).toBe("not_found");
  });

  it("rename, remove and mkdir", async () => {
    const { fake, session } = await setup({ files: { "/a.py": "x" } });
    await session.mkdir("/dir");
    await session.mkdir("/dir"); // exists: no error
    await session.rename("/a.py", "/dir/b.py");
    expect(fake.readText("/dir/b.py")).toBe("x");
    await session.remove("/dir/b.py");
    await session.remove("/dir");
    expect(fake.dirs.has("/dir")).toBe(false);
    const err = await session.remove("/dir").catch((e) => e);
    expect(err.code).toBe("not_found");
  });
});

describe("identify", () => {
  it("over Wi-Fi posts to /xrp/identify even while running", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 204, json: async () => null }));
    vi.stubGlobal("fetch", fetchMock);
    const { fake, session } = await setup({ kind: "wifi", host: "10.49.242.25" });
    const { run } = await startLoop(fake, session);
    await session.identify();
    expect(fetchMock).toHaveBeenCalledWith("http://10.49.242.25/xrp/identify", expect.objectContaining({ method: "POST" }));
    await session.stop();
    await run;
  });

  it("over USB runs the snippet, and is rejected while running", async () => {
    const { fake, session } = await setup();
    await session.identify();
    expect(fake.identifyCount).toBe(1);
    const { run } = await startLoop(fake, session);
    await expect(session.identify()).rejects.toBeInstanceOf(RobotBusyError);
    await session.stop();
    await run;
  });
});

describe("Bluetooth output limit", () => {
  it("SNIPPET_INFO and snippetReadFileChunk lines stay under 160 characters", async () => {
    const { fake, session } = await setup({
      kind: "bluetooth",
      files: {
        "/lib/XRPLib/version.py": "__version__ = '2.10.14'\n",
        "/lib/xrpcode/VERSION": "10.20.30\n",
        // Longest name (24) and SSID (32).
        "/lib/xrpcode/config.json": JSON.stringify({ name: "a".repeat(24), wifi: { ssid: "s".repeat(32) } }),
        "/big.bin": new Uint8Array(1000).fill(255),
      },
      wifi: { connected: true, ip: "255.255.255.255" },
    });
    let raw = "";
    fake.transport.onData((d) => (raw += Buffer.from(d).toString("latin1")));
    await session.info();
    await session.readFile("/big.bin");
    const lines = raw.split("\r\n").flatMap((l) => l.split("\u0004"));
    expect(Math.max(...lines.map((l) => l.length))).toBeLessThan(160);
  });

  it("the fake reproduces bug B1: output packets are cut to mtu - 3", async () => {
    const { session } = await setup({ kind: "bluetooth", mtu: 185 });
    const r = await session.exec("print('x'*150)");
    expect(r.stdout).toBe("x".repeat(150) + "\r\n"); // 152 bytes fit in one 182-byte packet
    const long = await session.exec("print('y'*400)");
    expect(long.stdout.length).toBeLessThan(402);
  });
});

describe("controller lease (#131)", () => {
  const isClaim = (c: string) => c.includes("_c.claim(");

  it("claims before the first command; granted gives controller", async () => {
    const { fake, session } = await setup({}, { clientId: "me" });
    expect(session.control.state).toBe("pending");
    const seen: string[] = [];
    session.onControl((c) => seen.push(c.state));
    await session.info();
    expect(fake.commands.findIndex(isClaim)).toBeLessThan(fake.commands.indexOf(SNIPPET_INFO));
    expect(session.control).toEqual({ state: "controller", holder: null, reason: null });
    expect(fake.lease).toEqual({ clientId: "me", transport: "usb" });
    expect(seen).toEqual(["controller"]);
  });

  it("another holder gives read_only/busy; commands reject, info still works", async () => {
    const { fake, session } = await setup({}, { clientId: "me" });
    fake.lease = { clientId: "other", transport: "wifi" };
    expect(await session.claimControl()).toEqual({ state: "read_only", holder: "wifi", reason: "busy" });
    const count = fake.commands.length;
    const written = fake.received.length;
    await expect(session.listDir("/")).rejects.toBeInstanceOf(RobotBusyError);
    await expect(session.run("/x.py", () => undefined)).rejects.toBeInstanceOf(RobotBusyError);
    await expect(session.consoleWrite(utf8Encode("x"))).rejects.toBeInstanceOf(RobotBusyError);
    await expect(session.stop()).rejects.toBeInstanceOf(RobotBusyError);
    expect(fake.commands.length).toBe(count);
    expect(fake.received.length).toBe(written);
    expect((await session.info()).id).toBe("bd545c596a4d500a");
  });

  it("takeover claims the lease", async () => {
    const { fake, session } = await setup({}, { clientId: "me" });
    fake.lease = { clientId: "other", transport: "wifi" };
    await session.claimControl();
    expect(await session.claimControl(true)).toEqual({ state: "controller", holder: null, reason: null });
    expect(fake.lease?.clientId).toBe("me");
    await expect(session.listDir("/")).resolves.toBeDefined();
  });

  it("a notice with another id during run() makes it read-only; its own id is ignored", async () => {
    const { fake, session } = await setup({}, { clientId: "me" });
    await session.claimControl();
    const out: string[] = [];
    session.onConsole((d) => out.push(Buffer.from(d).toString()));
    const { run } = await startLoop(fake, session);
    fake.notice("usb", "me");
    await new Promise((r) => setTimeout(r, 30));
    expect(session.control.state).toBe("controller");
    fake.notice("wifi", "other");
    const result = await run;
    expect(result.stderr).toBe("taken over by another device");
    expect(session.running).toBe(false);
    expect(session.control).toEqual({ state: "read_only", holder: "wifi", reason: "taken_over" });
    expect(out.join("")).not.toContain("xrp;lease");
  });

  it("a running program without a prompt gives read_only/running after only CR", async () => {
    const { fake, session } = await setup();
    await startLoop(fake, session);
    const other = new ReplRobotSession(fake.transport, { clientId: "me" });
    const before = fake.received.length;
    expect(await other.claimControl()).toEqual({ state: "read_only", holder: null, reason: "running" });
    expect(fake.received.slice(before).map((b) => Buffer.from(b).toString())).toEqual(["\r"]);
    expect(fake.commands.some(isClaim)).toBe(false);
    await session.stop();
  });

  it("claimControl(true) interrupts a foreign program, then claims", async () => {
    const { fake, session } = await setup();
    const { run } = await startLoop(fake, session);
    const other = new ReplRobotSession(fake.transport, { clientId: "me" });
    await other.claimControl();
    expect(other.control.reason).toBe("running");
    expect(await other.claimControl(true)).toEqual({ state: "controller", holder: null, reason: null });
    await run;
    expect(fake.lease?.clientId).toBe("me");
  });

  it("a robot without the service counts as controller", async () => {
    const { session } = await setup({ service: false }, { clientId: "me" });
    expect((await session.claimControl()).state).toBe("controller");
  });

  it("an older XRP local (console without claim/release) counts as none (#153)", () => {
    // The fake cannot model a missing attribute, so assert the snippets catch it.
    expect(SNIPPET_LEASE_CLAIM("me", "usb", false)).toContain("(ImportError,AttributeError)");
    expect(SNIPPET_LEASE_RELEASE("me")).toContain("(ImportError,AttributeError)");
  });

  it("close() as controller releases the lease", async () => {
    const { fake, session } = await setup({}, { clientId: "me" });
    await session.claimControl();
    expect(fake.lease).not.toBeNull();
    await session.close();
    expect(fake.commands.some((c) => c.startsWith(SNIPPET_LEASE_RELEASE("x").split("\n_x(")[0]))).toBe(true);
    expect(fake.lease).toBeNull();
  });

  it("a Wi-Fi session starts as controller", async () => {
    const { session } = await setup({ kind: "wifi" }, { clientId: "me" });
    expect(session.control).toEqual({ state: "controller", holder: null, reason: null });
  });
});
