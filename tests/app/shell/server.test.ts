import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { FastifyPluginAsync } from "fastify";
import { setPathsForTests, logDir } from "../../../app/src/paths";
import { createServer, type ServerModules } from "../../../app/src/server";
import { HOST_HEADER, WEBSITE, makeSettings, tempDir } from "./_helpers";

vi.mock("@xrpcode/core", () => ({ RobotError: class extends Error {}, RobotBusyError: class {}, RobotTimeoutError: class {}, robotErrorToJson: () => ({}) }));

/** Records the order of shutdown calls. */
let calls: string[];

/** Fake module factories: each module's routes echo their prefix and body. */
function fakeModules(): ServerModules {
  const echo =
    (name: string): FastifyPluginAsync =>
    async (f) => {
      f.get("/ping", async () => ({ module: name }));
      f.put("/file", async (req) => ({ module: name, size: (req.body as Buffer).length }));
      f.post("/exec", async (req) => ({ module: name, got: typeof req.body }));
    };
  const manager = {
    summaries: () => [
      { id: "aaaa", connection: { transport: "usb" } },
      { id: "bbbb", connection: null },
    ],
    disconnect: vi.fn(async (id: string) => void calls.push("disconnect:" + id)),
  };
  return {
    createStore: () => ({}),
    createDiscovery: () => ({ start: () => calls.push("discovery.start"), stop: () => void calls.push("discovery.stop") }),
    createManager: () => manager,
    createWorkspaces: () => ({ close: () => void calls.push("workspaces.close") }),
    createAgent: () => ({
      routes: echo("agent"),
      mcpHandler: async (_req, res) => {
        res.statusCode = 200;
        res.end("mcp-ok");
      },
      close: async () => void calls.push("agent.close"),
    }),
    connectionRoutes: () => echo("connection"),
    setupRoutes: () => echo("setup"),
    workspaceRoutes: () => echo("workspace"),
  };
}

const headers = { host: HOST_HEADER, origin: WEBSITE };

beforeEach(async () => {
  calls = [];
  setPathsForTests(await tempDir());
});

describe("createServer", () => {
  it("serves health and every module's routes", async () => {
    const server = await createServer(makeSettings(), fakeModules());
    const health = await server.fastify.inject({ url: "/api/health", headers });
    expect(health.json()).toMatchObject({ app: "xrpcode", client_id: "0123456789abcdef0123456789abcdef", update: null });
    expect(typeof health.json().version).toBe("string");
    for (const m of ["connection", "setup", "workspace", "agent"]) {
      const r = await server.fastify.inject({ url: `/api/${m}/ping`, headers });
      expect(r.json()).toEqual({ module: m });
    }
    const mcp = await server.fastify.inject({ method: "POST", url: "/mcp", headers: { host: HOST_HEADER, "content-type": "application/json" }, payload: "{}" });
    expect(mcp.body).toBe("mcp-ok");
    const root = await server.fastify.inject({ url: "/", headers: { host: HOST_HEADER } });
    expect(root.body).toContain("xrpVibe is running");
    await server.stop();
  });

  it("stops modules in order", async () => {
    const server = await createServer(makeSettings(), fakeModules());
    await server.stop();
    expect(calls).toEqual(["agent.close", "workspaces.close", "disconnect:aaaa", "discovery.stop"]);
  });

  it("never logs request bodies", async () => {
    const server = await createServer(makeSettings(), fakeModules());
    const secretCode = "wifi_password_SECRET_1234";
    const secretFile = "FILE_CONTENT_SECRET_5678";
    await server.fastify.inject({ method: "POST", url: "/api/connection/exec", headers: { ...headers, "content-type": "application/json" }, payload: { code: secretCode } });
    await server.fastify.inject({ method: "PUT", url: "/api/workspace/file", headers: { ...headers, "content-type": "application/octet-stream" }, payload: secretFile });
    await server.stop();
    // The pino-roll transport writes from a worker thread: wait until it has flushed.
    const readLogs = async () => {
      const files = (await readdir(logDir())).filter((f) => f.endsWith(".log"));
      return (await Promise.all(files.map((f) => readFile(join(logDir(), f), "utf8")))).join("\n");
    };
    await vi.waitFor(async () => expect(await readLogs()).toContain("incoming request"), { timeout: 5000 });
    const log = await readLogs();
    expect(log).not.toContain(secretCode);
    expect(log).not.toContain(secretFile);
  });
});
