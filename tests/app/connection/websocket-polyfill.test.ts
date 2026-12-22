// The app's WebSocket for core's WebSocketTransport (specs/connection.md, #170).
import type { AddressInfo } from "node:net";
import { afterEach, expect, it, vi } from "vitest";
import { WebSocketServer } from "ws";
import { WebSocketTransport } from "@xrpcode/core";
import { installWebSocket } from "../../../app/src/connection/websocket-polyfill";

afterEach(() => vi.unstubAllGlobals());

it("lets WebSocketTransport exchange bytes in a runtime without WebSocket", async () => {
  vi.stubGlobal("WebSocket", undefined);
  installWebSocket();
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise((r) => server.once("listening", r));
  let extensions: unknown;
  server.on("connection", (ws, req) => {
    extensions = req.headers["sec-websocket-extensions"];
    ws.on("message", (data) => ws.send(data, { binary: true }));
  });
  const { port } = server.address() as AddressInfo;
  const t = new WebSocketTransport({ host: `127.0.0.1:${port}`, clientId: "app", busyWindowMs: 10 });
  try {
    await t.open();
    const got = new Promise<Uint8Array>((r) => t.onData(r));
    await t.write(new Uint8Array([1, 2, 3]));
    expect([...(await got)]).toEqual([1, 2, 3]);
    expect(extensions).toBeUndefined();
  } finally {
    await t.close();
    server.close();
  }
});

it("keeps an existing WebSocket", () => {
  const own = class {};
  vi.stubGlobal("WebSocket", own);
  installWebSocket();
  expect(globalThis.WebSocket).toBe(own);
});
