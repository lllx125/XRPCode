// probeApp / waitForApp / appRequest / appSocket with mocked fetch and WebSocket (specs/connection.md).
import { RobotBusyError, RobotTimeoutError } from "@xrpcode/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appRequest, appSocket, isOlderVersion, probeApp, waitForApp } from "@/connection/app-client";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("isOlderVersion", () => {
  it("compares dotted numeric versions", () => {
    expect(isOlderVersion("0.9.1", "0.10.0")).toBe(true);
    expect(isOlderVersion("v1.2", "1.2.0")).toBe(false);
    expect(isOlderVersion("1.2.0", "v1.2")).toBe(false);
    expect(isOlderVersion("1.0.0", "1.0.0")).toBe(false);
    expect(isOlderVersion("2.0.0", "1.9.9")).toBe(false);
  });
});

describe("probeApp", () => {
  it("returns AppInfo on success", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ app: "xrpcode", version: "1.2.3", client_id: "abc" })));
    expect(await probeApp()).toEqual({ version: "1.2.3", clientId: "abc", update: null });
  });

  it("passes a well-formed update and drops a malformed one (#49)", async () => {
    const update = { version: "1.3.0", url: "https://github.com/lllx125/XRPCode/releases/tag/app-v1.3.0" };
    vi.stubGlobal("fetch", vi.fn(async () => json({ app: "xrpcode", version: "1.2.3", client_id: "abc", update })));
    expect((await probeApp())?.update).toEqual(update);
    vi.stubGlobal("fetch", vi.fn(async () => json({ app: "xrpcode", version: "1.2.3", update: { version: 2, url: "javascript:x" } })));
    expect((await probeApp())?.update).toBeNull();
  });

  it("returns null on a network error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("blocked"))));
    expect(await probeApp()).toBeNull();
  });

  it("returns null for a wrong app field", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ app: "something-else" })));
    expect(await probeApp()).toBeNull();
  });

  it("returns null on timeout", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => new Promise((_res, rej) => init.signal?.addEventListener("abort", () => rej(new Error("abort"))))),
    );
    const p = probeApp(800);
    await vi.advanceTimersByTimeAsync(900);
    expect(await p).toBeNull();
  });
});

describe("waitForApp", () => {
  beforeEach(() => vi.useFakeTimers());

  it("polls until the app answers", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => (++calls < 3 ? Promise.reject(new Error("no")) : json({ app: "xrpcode", version: "1", client_id: "c" }))));
    const p = waitForApp(15000);
    await vi.advanceTimersByTimeAsync(3000);
    expect(await p).toEqual({ version: "1", clientId: "c", update: null });
    expect(calls).toBe(3);
  });

  it("gives up after the timeout", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("no"))));
    const p = waitForApp(5000);
    await vi.advanceTimersByTimeAsync(6000);
    expect(await p).toBeNull();
  });
});

describe("appRequest", () => {
  it("turns 409 {code: busy} into RobotBusyError", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ code: "busy", message: "in use" }, 409)));
    await expect(appRequest("/api/x")).rejects.toBeInstanceOf(RobotBusyError);
  });

  it("turns 504 {code: timeout} into RobotTimeoutError", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ code: "timeout", message: "slow" }, 504)));
    await expect(appRequest("/api/x")).rejects.toBeInstanceOf(RobotTimeoutError);
  });

  it("turns a network failure into app_unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("fail"))));
    await expect(appRequest("/api/x")).rejects.toMatchObject({ code: "app_unreachable" });
  });

  it("parses JSON, bytes, 204 and empty 202 (#176)", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ a: 1 }))
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "application/octet-stream" } }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await appRequest("/a")).toEqual({ a: 1 });
    expect(await appRequest("/b")).toEqual(new Uint8Array([1, 2, 3]));
    expect(await appRequest("/c", { method: "POST", json: { x: 1 } })).toBeUndefined();
    expect(await appRequest("/d", { method: "POST", json: { text: "hi" } })).toBeUndefined();
    expect(fetchMock.mock.calls[2][0]).toBe("http://127.0.0.1:27823/c");
    expect(fetchMock.mock.calls[2][1].body).toBe('{"x":1}');
  });
});

describe("appSocket", () => {
  class MockSocket {
    static all: MockSocket[] = [];
    readyState = 0;
    binaryType = "";
    sent: unknown[] = [];
    onopen: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onmessage: ((ev: { data: unknown }) => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(public url: string) {
      MockSocket.all.push(this);
    }
    send(d: unknown) {
      this.sent.push(d);
    }
    close() {
      this.readyState = 3;
      this.onclose?.();
    }
  }
  beforeEach(() => {
    MockSocket.all = [];
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", MockSocket);
  });

  it("reconnects after a drop and stops after close()", async () => {
    const onOpen = vi.fn();
    const sock = appSocket("/api/connection/events", { onMessage: () => undefined, onOpen });
    expect(MockSocket.all[0].url).toBe("ws://127.0.0.1:27823/api/connection/events");
    MockSocket.all[0].readyState = 1;
    MockSocket.all[0].onopen?.();
    expect(onOpen).toHaveBeenCalledTimes(1);

    MockSocket.all[0].readyState = 3;
    MockSocket.all[0].onclose?.(); // dropped by the network
    await vi.advanceTimersByTimeAsync(2000);
    expect(MockSocket.all).toHaveLength(2);

    sock.close();
    MockSocket.all[1].onclose?.();
    await vi.advanceTimersByTimeAsync(10000);
    expect(MockSocket.all).toHaveLength(2);
  });

  it("keeps messages sent before the socket opened", () => {
    const sock = appSocket("/x", { onMessage: () => undefined });
    sock.send("hello");
    MockSocket.all[0].readyState = 1;
    MockSocket.all[0].onopen?.();
    expect(MockSocket.all[0].sent).toEqual(["hello"]);
  });
});
