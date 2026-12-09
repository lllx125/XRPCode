// The local HTTP API: one Fastify instance that wires every module's routes.
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import Fastify, { type FastifyInstance, type FastifyPluginAsync } from "fastify";
import websocket from "@fastify/websocket";
import pino from "pino";
import pkg from "../package.json";
import { APP_NAME, HOST, PORT } from "./constants.js";
import { errorHandler } from "./errors.js";
import { dataDir, logDir, workspacesDir } from "./paths.js";
import { devEnabled, securityHook } from "./security.js";
import type { Settings } from "./settings.js";
import * as updates from "./updates.js";

export * from "./constants.js";

// Minimal views of the other modules' classes (only what the shell uses), so the
// shell compiles and is testable without importing those modules' code.
export interface ManagerLike {
  summaries(): Array<{ id: string | null; connection: unknown | null }>;
  disconnect(robotId: string): Promise<void> | void;
}
export interface DiscoveryLike {
  start(): void;
  stop(): void;
}
export interface WorkspacesLike {
  close(): Promise<void> | void;
}
export interface AgentLike {
  routes: FastifyPluginAsync;
  mcpHandler(req: IncomingMessage, res: ServerResponse, parsedBody: unknown): Promise<void>;
  close(): Promise<void>;
}

/** Factories for the other modules; tests inject fakes, production loads the real ones. */
export interface ServerModules {
  createStore(): unknown;
  createDiscovery(store: unknown, onChange: () => void): DiscoveryLike;
  createManager(store: unknown, discovery: DiscoveryLike, clientId: string): ManagerLike;
  createWorkspaces(manager: ManagerLike, root: string): WorkspacesLike;
  createAgent(deps: { manager: ManagerLike; workspaces: WorkspacesLike; settings: Settings }): AgentLike;
  connectionRoutes(manager: ManagerLike): FastifyPluginAsync;
  setupRoutes(opts: { devMode: () => boolean }): FastifyPluginAsync;
  workspaceRoutes(workspaces: WorkspacesLike): FastifyPluginAsync;
}

/**
 * The OS folder chooser (Electron `dialog`), used by the Coding Panel's "Choose..." button.
 * The app has no window, so it is brought to the front first; resolves to `null` when cancelled.
 */
async function electronPickFolder(): Promise<string | null> {
  const { app, dialog } = await import("electron");
  app.focus({ steal: true });
  const r = await dialog.showOpenDialog({ properties: ["openDirectory", "createDirectory"] });
  return r.canceled || r.filePaths.length === 0 ? null : r.filePaths[0];
}

/** Loads the real modules lazily (they are written by other modules' owners). */
async function defaultModules(): Promise<ServerModules> {
  const [conn, api, setup, ws, agent] = await Promise.all([
    import("./connection/index.js"),
    import("./connection/api.js"),
    import("./robot-setup/api.js"),
    import("./workspace/index.js"),
    import("./agent/index.js"),
  ]);
  const wsApi = await import("./workspace/api.js");
  const real: ServerModules = {
    createStore: () => new conn.KnownRobotStore(),
    createDiscovery: (store, onChange) => new conn.Discovery(store as InstanceType<typeof conn.KnownRobotStore>, onChange),
    createManager: (store, discovery, clientId) => new conn.ConnectionManager(
        store as InstanceType<typeof conn.KnownRobotStore>,
        discovery as InstanceType<typeof conn.Discovery>,
        clientId,
      ),
    createWorkspaces: (manager, root) => new ws.WorkspaceManager(manager as InstanceType<typeof conn.ConnectionManager>, root, dataDir()),
    createAgent: (deps) => agent.createAgent(deps),
    connectionRoutes: (m) => api.connectionRoutes(m as InstanceType<typeof conn.ConnectionManager>),
    setupRoutes: (opts) => setup.setupRoutes(opts),
    workspaceRoutes: (w) => wsApi.workspaceRoutes(w as InstanceType<typeof ws.WorkspaceManager>, { pickFolder: electronPickFolder }),
  };
  return real;
}

/** Runs `p` but gives up waiting after `ms`, so one stuck module cannot block quitting. */
async function withTimeout(p: Promise<unknown> | unknown, ms = 5_000): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      Promise.resolve(p).catch(() => undefined),
      new Promise((resolve) => (timer = setTimeout(resolve, ms))),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export interface AppServer {
  fastify: FastifyInstance;
  start(): Promise<void>;
  stop(): Promise<void>;
  manager: ManagerLike;
}

export async function createServer(settings: Settings, modules?: ServerModules): Promise<AppServer> {
  const mods = modules ?? (await defaultModules());

  // Logs rotate (1 MB x 3 files). Request bodies are never logged: Fastify's
  // default request serializer only records method, url, host and remote address.
  const logger = pino(
    { level: process.env.XRPCODE_DEBUG === "1" ? "debug" : "info" },
    pino.transport({
      target: "pino-roll",
      options: { file: join(logDir(), "xrpcode"), extension: ".log", size: "1m", limit: { count: 3 }, mkdir: true },
    }),
  );
  const fastify = Fastify({ loggerInstance: logger }) as unknown as FastifyInstance;

  await fastify.register(websocket);
  fastify.addHook("onRequest", securityHook(settings));
  fastify.setErrorHandler(errorHandler);
  // Raw uploads (workspace files) arrive as application/octet-stream, up to 2 MB.
  fastify.addContentTypeParser("application/octet-stream", { parseAs: "buffer", bodyLimit: 2 * 1024 * 1024 }, (_req, body, done) =>
    done(null, body),
  );

  // Build the modules in dependency order.
  const store = mods.createStore();
  const discovery = mods.createDiscovery(store, () => undefined);
  const manager = mods.createManager(store, discovery, settings.clientId);
  const workspaces = mods.createWorkspaces(manager, workspacesDir());
  const agent = mods.createAgent({ manager, workspaces, settings });

  await fastify.register(mods.connectionRoutes(manager), { prefix: "/api/connection" });
  await fastify.register(mods.setupRoutes({ devMode: () => devEnabled(settings) }), { prefix: "/api/setup" });
  await fastify.register(mods.workspaceRoutes(workspaces), { prefix: "/api/workspace" });
  await fastify.register(agent.routes, { prefix: "/api/agent" });

  // MCP clients speak raw Node HTTP; hand over the socket and let Agent answer.
  fastify.all("/mcp", async (request, reply) => {
    reply.hijack();
    await agent.mcpHandler(request.raw, reply.raw, request.body);
  });

  fastify.get("/api/health", async () => ({
    app: APP_NAME,
    version: pkg.version,
    client_id: settings.clientId,
    update: updates.latest(),
  }));

  fastify.get("/", async (_request, reply) =>
    reply
      .type("text/html")
      .send(
        '<!doctype html><title>xrpVibe</title><p>xrpVibe is running. Open <a href="https://xrpcode.cornellcuprobotics.com">xrpcode.cornellcuprobotics.com</a></p>',
      ),
  );

  return {
    fastify,
    manager,
    async start() {
      discovery.start();
      updates.startCheck();
      await fastify.listen({ host: HOST, port: PORT }); // rejects with EADDRINUSE if taken
    },
    async stop() {
      updates.stopCheck();
      await withTimeout(agent.close());
      await withTimeout(workspaces.close());
      for (const s of manager.summaries()) {
        if (s.connection && s.id) await withTimeout(manager.disconnect(s.id));
      }
      await withTimeout(discovery.stop());
      await withTimeout(fastify.close());
    },
  };
}
