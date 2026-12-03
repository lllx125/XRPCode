import { afterEach, describe, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import websocket from "@fastify/websocket";
import WebSocket from "ws";
import { securityHook } from "../../../app/src/security";
import { HOST_HEADER, WEBSITE, makeSettings } from "./_helpers";

let app: FastifyInstance;

/** Builds a bare Fastify app with only the security hook and dummy routes. */
async function build(settings = makeSettings()) {
  app = Fastify();
  await app.register(websocket);
  app.addHook("onRequest", securityHook(settings));
  app.get("/api/x", async () => ({ ok: true }));
  app.get("/api/ws", { websocket: true }, (socket) => socket.close());
  app.all("/mcp", async () => ({ mcp: true }));
  return app;
}

afterEach(async () => {
  await app?.close();
});

const get = (url: string, headers: Record<string, string>) => app.inject({ method: "GET", url, headers });

describe("security hook", () => {
  it("allows the website origin and sets CORS headers", async () => {
    await build();
    const res = await get("/api/x", { host: HOST_HEADER, origin: WEBSITE });
    expect(res.statusCode).toBe(200);
    expect(res.headers["access-control-allow-origin"]).toBe(WEBSITE);
    expect(res.headers.vary).toContain("Origin");
    expect(res.headers["access-control-allow-methods"]).toContain("PATCH");
    expect(res.headers["access-control-allow-headers"]).toBe("Content-Type");
  });

  it("refuses a foreign origin, a missing origin and a bad host", async () => {
    await build();
    expect((await get("/api/x", { host: HOST_HEADER, origin: "https://evil.com" })).statusCode).toBe(403);
    expect((await get("/api/x", { host: HOST_HEADER })).statusCode).toBe(403);
    expect((await get("/api/x", { host: "evil.com:47823", origin: WEBSITE })).statusCode).toBe(421);
  });

  it("refuses a WebSocket upgrade from a foreign origin and accepts the website", async () => {
    await build();
    await app.listen({ host: "127.0.0.1", port: 0 });
    const port = (app.server.address() as { port: number }).port;
    const open = (origin: string) =>
      new Promise<number | "open">((resolve) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/api/ws`, { headers: { host: HOST_HEADER, origin } });
        ws.on("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
        ws.on("open", () => resolve("open"));
        ws.on("error", () => undefined);
      });
    expect(await open("https://evil.com")).toBe(403);
    expect(await open(WEBSITE)).toBe("open");
  });

  it("answers preflights, including Private Network Access", async () => {
    await build();
    const res = await app.inject({
      method: "OPTIONS",
      url: "/api/x",
      headers: { host: HOST_HEADER, origin: WEBSITE, "access-control-request-private-network": "true" },
    });
    expect(res.statusCode).toBe(204);
    expect(res.headers["access-control-allow-private-network"]).toBe("true");
  });

  it("/mcp needs no origin, refuses any origin, and still checks the host", async () => {
    await build();
    expect((await get("/mcp", { host: HOST_HEADER })).statusCode).toBe(200);
    expect((await get("/mcp", { host: HOST_HEADER, origin: "https://evil.com" })).statusCode).toBe(403);
    expect((await get("/mcp", { host: HOST_HEADER, origin: WEBSITE })).statusCode).toBe(403);
    expect((await get("/mcp", { host: "evil.com:47823" })).statusCode).toBe(421);
  });

  it("allows dev origins only in dev mode", async () => {
    const dev = "http://localhost:5173";
    await build();
    expect((await get("/api/x", { host: HOST_HEADER, origin: dev })).statusCode).toBe(403);
    await app.close();
    await build(makeSettings({ devMode: true }));
    expect((await get("/api/x", { host: HOST_HEADER, origin: dev })).statusCode).toBe(200);
  });
});
