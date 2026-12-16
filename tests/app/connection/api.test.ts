// Tests of the Connection HTTP/WebSocket API with a manager backed by FakeRobots
// (specs/connection.md → "tests/app/connection/api.test.ts").
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../app/src/connection/transports/serial", async () => (await import("./_fakes")).serialMock);
vi.mock("../../../app/src/connection/transports/ble", async () => (await import("./_fakes")).bleMock);
vi.mock("@xrpcode/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@xrpcode/core")>()),
  // See _fakes.ts: routed through globalThis to avoid an import cycle.
  WebSocketTransport: vi.fn(function (o: unknown) {
    return (globalThis as Record<string, (o: unknown) => unknown>).__fakeWebSocketTransport(o);
  }),
}));

import { Writable } from "node:stream";
import Fastify, { type FastifyInstance } from "fastify";
import websocket from "@fastify/websocket";
import {
  RobotBusyError,
  RobotError,
  RobotTimeoutError,
  encodeXpp,
  robotErrorFromJson,
  utf8Decode,
} from "@xrpcode/core";
import { FakeRobot } from "../../core/connection/fake-robot";
import { errorHandler } from "../../../app/src/errors";
import { connectionRoutes } from "../../../app/src/connection/api";
import { ConnectionManager } from "../../../app/src/connection/manager";
import { FakeDiscovery, ID, addRobot, reset, tempStore, until, usbSeen } from "./_fakes";

const SECRET = "wlan.connect('net', 'hunter2-secret')";

let app: FastifyInstance;
let mgr: ConnectionManager;
let disc: FakeDiscovery;
let robot: FakeRobot;
let logs: string;

async function build(): Promise<void> {
  logs = "";
  const stream = new Writable({
    write(chunk, _enc, cb) {
      logs += chunk.toString();
      cb();
    },
  });
  app = Fastify({ logger: { level: "trace", stream } });
  await app.register(websocket);
  app.setErrorHandler(errorHandler);
  app.addContentTypeParser("application/octet-stream", { parseAs: "buffer" }, (_r, body, done) => done(null, body));
  await app.register(connectionRoutes(mgr), { prefix: "/api/connection" });
}

beforeEach(async () => {
  reset();
  const store = await tempStore();
  disc = new FakeDiscovery();
  mgr = new ConnectionManager(store, disc.asDiscovery(), "app-client");
  robot = addRobot("usb", "/dev/a");
  disc.set({ usb: [usbSeen("/dev/a")] });
  await build();
});
afterEach(async () => {
  await app.close();
});

const base = "/api/connection";
const connect = () => app.inject({ method: "POST", url: `${base}/robots/${ID}/connect`, payload: {} });

describe("take-over (#131)", () => {
  it("POST /robots/{id}/take-over returns the new ControlInfo; not connected is 404", async () => {
    const early = await app.inject({ method: "POST", url: `${base}/robots/${ID}/take-over` });
    expect(early.statusCode).toBe(404);

    robot.lease = { clientId: "other", transport: "wifi" };
    await connect();
    const list = await app.inject({ method: "GET", url: `${base}/robots` });
    expect(list.json()[0].control).toEqual({ state: "read_only", holder: "wifi", reason: "busy" });

    const res = await app.inject({ method: "POST", url: `${base}/robots/${ID}/take-over` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ state: "controller", holder: null, reason: null });
    expect(robot.lease?.clientId).toBe("app-client");
  });
});

describe("routes", () => {
  it("return the documented shapes", async () => {
    const list = await app.inject({ method: "GET", url: `${base}/robots` });
    expect(list.json()[0]).toMatchObject({ id: ID, best: "usb", connection: null });

    const c = await connect();
    expect(c.statusCode).toBe(200);
    expect(c.json()).toMatchObject({ id: ID, connection: { transport: "usb", state: "connected", pinned: false } });

    const info = await app.inject({ method: "GET", url: `${base}/robots/${ID}/info?refresh=1` });
    expect(info.json()).toMatchObject({ id: ID, shortId: "d500a" });

    const put = await app.inject({
      method: "PUT",
      url: `${base}/robots/${ID}/file?path=/a.txt`,
      headers: { "content-type": "application/octet-stream" },
      payload: Buffer.from("hello"),
    });
    expect(put.statusCode).toBe(204);
    const get = await app.inject({ method: "GET", url: `${base}/robots/${ID}/file?path=/a.txt` });
    expect(get.headers["content-type"]).toContain("application/octet-stream");
    expect(get.body).toBe("hello");
    const files = await app.inject({ method: "GET", url: `${base}/robots/${ID}/files?path=/` });
    expect(files.json()).toEqual(expect.arrayContaining([{ name: "a.txt", type: "file", size: 5 }]));

    expect((await app.inject({ method: "POST", url: `${base}/robots/${ID}/mkdir`, payload: { path: "/d" } })).statusCode).toBe(204);
    expect(
      (await app.inject({ method: "POST", url: `${base}/robots/${ID}/rename`, payload: { src: "/a.txt", dst: "/d/b.txt" } }))
        .statusCode,
    ).toBe(204);
    expect(robot.readText("/d/b.txt")).toBe("hello");
    expect((await app.inject({ method: "DELETE", url: `${base}/robots/${ID}/file?path=/d/b.txt` })).statusCode).toBe(204);

    robot.setProgram("/main.py", FakeRobot.programPrinting(["one", "two"], 5));
    const run = await app.inject({ method: "POST", url: `${base}/robots/${ID}/run`, payload: { path: "/main.py" } });
    expect(run.json()).toMatchObject({ stdout: expect.stringContaining("two"), stderr: "" });

    expect((await app.inject({ method: "POST", url: `${base}/robots/${ID}/identify` })).statusCode).toBe(204);
    expect((await app.inject({ method: "POST", url: `${base}/robots/${ID}/stop` })).statusCode).toBe(204);
    const sw = await app.inject({ method: "POST", url: `${base}/robots/${ID}/switch`, payload: { transport: "usb" } });
    expect(sw.json().connection.pinned).toBe(true);
    expect((await app.inject({ method: "POST", url: `${base}/robots/${ID}/disconnect` })).statusCode).toBe(204);
    expect(mgr.session(ID)).toBeNull();
  });

  it("does not log exec code", async () => {
    await connect();
    const r = await app.inject({ method: "POST", url: `${base}/robots/${ID}/exec`, payload: { code: SECRET } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toHaveProperty("stdout");
    expect(logs).toContain("/exec");
    expect(logs).not.toContain("hunter2");
  });

  it("maps errors to 409 / 404 / 504 / 502 with round-tripping bodies", async () => {
    const unknown = await app.inject({ method: "POST", url: `${base}/robots/ffffffffffffffff/connect`, payload: {} });
    expect(unknown.statusCode).toBe(404);
    const notConnected = await app.inject({ method: "GET", url: `${base}/robots/${ID}/info` });
    expect(notConnected.statusCode).toBe(404);

    await connect();
    const s = mgr.session(ID)!;
    const cases: [Error, number, unknown][] = [
      [new RobotBusyError("busy"), 409, RobotBusyError],
      [new RobotError("not_found", "missing"), 404, RobotError],
      [new RobotTimeoutError("slow"), 504, RobotTimeoutError],
      [new RobotError("robot_exception", "boom"), 502, RobotError],
    ];
    for (const [err, code, cls] of cases) {
      vi.spyOn(s, "exec").mockRejectedValueOnce(err);
      const r = await app.inject({ method: "POST", url: `${base}/robots/${ID}/exec`, payload: { code: "x" } });
      expect(r.statusCode).toBe(code);
      const back = robotErrorFromJson(r.json());
      expect(back).toBeInstanceOf(cls as never);
      expect(back.code).toBe((err as RobotError).code);
    }
  });
});

describe("WebSockets", () => {
  async function listen(): Promise<string> {
    await app.listen({ host: "127.0.0.1", port: 0 });
    const addr = app.server.address() as { port: number };
    return `ws://127.0.0.1:${addr.port}${base}`;
  }
  function open(url: string): Promise<{ ws: WebSocket; messages: (string | Uint8Array)[] }> {
    const ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";
    const messages: (string | Uint8Array)[] = [];
    ws.onmessage = (e) => messages.push(typeof e.data === "string" ? e.data : new Uint8Array(e.data as ArrayBuffer));
    return new Promise((resolve, reject) => {
      ws.onopen = () => resolve({ ws, messages });
      ws.onerror = reject;
    });
  }

  it("/events sends robots first and toggles discovery activity", async () => {
    const url = await listen();
    const { ws, messages } = await open(url + "/events");
    await until(() => messages.length > 0);
    expect(JSON.parse(messages[0] as string).type).toBe("robots");
    expect(disc.active).toBe(true);
    await connect();
    await until(() => messages.some((m) => typeof m === "string" && JSON.parse(m).type === "state"));
    ws.close();
    await until(() => !disc.active);
  });

  it("two console clients receive the same output, run output and XPP frames", async () => {
    const url = await listen();
    const a = await open(`${url}/robots/${ID}/console`); // opened before connecting
    await connect();
    const b = await open(`${url}/robots/${ID}/console`);
    robot.setProgram("/main.py", FakeRobot.programPrinting(["alpha", "beta"], 5));
    await app.inject({ method: "POST", url: `${base}/robots/${ID}/run`, payload: { path: "/main.py" } });
    const text = (msgs: (string | Uint8Array)[]) =>
      msgs.filter((m): m is Uint8Array => typeof m !== "string").map(utf8Decode).join("");
    await until(() => text(a.messages).includes("beta") && text(b.messages).includes("beta"));
    expect(text(a.messages)).toBe(text(b.messages));

    // Keystrokes reach the robot.
    a.ws.send(new TextEncoder().encode("x"));
    await until(() => robot.received.some((r) => utf8Decode(r).includes("x")));

    // XPP over the console socket: robot → client as hex text frames.
    robot.setProgram("/x.py", FakeRobot.programLoop({ xpp: true }));
    const s = mgr.session(ID)!;
    const run = s.run("/x.py", () => undefined);
    // `xpp_active` and the first XPP frame are separate messages: wait for both, not just the first.
    const startHex = Buffer.from(encodeXpp({ type: "program_start" })).toString("hex");
    await until(() => a.messages.some((m) => typeof m === "string" && m.includes("xpp_active")) && a.messages.some((m) => typeof m === "string" && m.includes(startHex)));
    const xpp = a.messages.filter((m) => typeof m === "string").map((m) => JSON.parse(m as string));
    expect(xpp).toContainEqual({ type: "xpp_active", active: true });
    expect(xpp.some((m) => m.type === "xpp" && m.hex === Buffer.from(encodeXpp({ type: "program_start" })).toString("hex"))).toBe(true);
    // client → robot
    a.ws.send(JSON.stringify({ type: "xpp", hex: Buffer.from(encodeXpp({ type: "var_update", values: [{ id: 38, type: 2, value: 1.5 }] })).toString("hex") }));
    await until(() => robot.xppReceived.some((m) => m.type === "var_update"));
    await s.stop();
    await run;
    a.ws.close();
    b.ws.close();
  });
});
