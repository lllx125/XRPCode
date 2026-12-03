/**
 * The workspace routes of the local HTTP API, mounted by the App shell at
 * `/api/workspace` (see `specs/coding-panel.md` -> "app/src/workspace/api.ts").
 * Errors are thrown and mapped by the shell's error handler.
 */
import type { FastifyPluginAsync } from "fastify";
import type { WebSocket } from "@fastify/websocket";
import { HttpError } from "../errors.js";
import type { WorkspaceManager } from "./manager.js";

export interface WorkspaceRoutesOptions {
  /** Opens a folder in the OS file manager; default is Electron's `shell.openPath` (injected for tests). */
  openPath?: (path: string) => Promise<unknown>;
}

/** Electron's `shell.openPath`, loaded only when the route is used. */
async function electronOpenPath(path: string): Promise<unknown> {
  const { shell } = await import("electron");
  return shell.openPath(path);
}

/** Reads the `path` query parameter of the file routes. */
function pathParam(query: unknown): string {
  const p = (query as { path?: unknown })?.path;
  if (typeof p !== "string") throw new HttpError(400, "bad_request", "Missing query parameter: path");
  return p;
}

export function workspaceRoutes(manager: WorkspaceManager, opts: WorkspaceRoutesOptions = {}): FastifyPluginAsync {
  const openPath = opts.openPath ?? electronOpenPath;
  return async (fastify) => {
    type P = { Params: { robotId: string } };

    fastify.get<P>("/:robotId", async (req) => {
      const ws = await manager.workspace(req.params.robotId);
      return { path: ws.root, robotConnected: ws.robotConnected };
    });

    fastify.get<P>("/:robotId/files", async (req) => {
      const ws = await manager.workspace(req.params.robotId);
      return ws.list(((req.query as { path?: string }).path ?? ""));
    });

    fastify.get<P>("/:robotId/file", async (req, reply) => {
      const ws = await manager.workspace(req.params.robotId);
      const data = await ws.read(pathParam(req.query));
      return reply.type("application/octet-stream").send(Buffer.from(data));
    });

    fastify.put<P>("/:robotId/file", async (req, reply) => {
      const ws = await manager.workspace(req.params.robotId);
      const body = req.body;
      const data = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === "string" ? body : "");
      await ws.write(pathParam(req.query), data);
      return reply.status(204).send();
    });

    fastify.delete<P>("/:robotId/file", async (req, reply) => {
      const ws = await manager.workspace(req.params.robotId);
      await ws.remove(pathParam(req.query));
      return reply.status(204).send();
    });

    fastify.post<P & { Body: { src?: string; dst?: string } }>("/:robotId/rename", async (req, reply) => {
      const { src, dst } = req.body ?? {};
      if (typeof src !== "string" || typeof dst !== "string") throw new HttpError(400, "bad_request", "src and dst are required");
      await (await manager.workspace(req.params.robotId)).rename(src, dst);
      return reply.status(204).send();
    });

    fastify.post<P & { Body: { path?: string } }>("/:robotId/mkdir", async (req, reply) => {
      const path = req.body?.path;
      if (typeof path !== "string") throw new HttpError(400, "bad_request", "path is required");
      await (await manager.workspace(req.params.robotId)).mkdir(path);
      return reply.status(204).send();
    });

    fastify.get<P & { Querystring: { refresh?: string } }>("/:robotId/status", async (req) => {
      const ws = await manager.workspace(req.params.robotId);
      return ws.status(req.query.refresh === "1");
    });

    fastify.post<P & { Body: { paths?: string[] } }>("/:robotId/pull", async (req) => {
      const ws = await manager.workspace(req.params.robotId);
      return ws.pull(req.body?.paths);
    });

    fastify.post<P & { Body: { paths?: string[]; force?: boolean } }>("/:robotId/upload", async (req) => {
      const ws = await manager.workspace(req.params.robotId);
      return ws.upload(req.body?.paths, req.body?.force === true);
    });

    fastify.post<P>("/:robotId/open-folder", async (req, reply) => {
      await openPath(await manager.path(req.params.robotId));
      return reply.status(204).send();
    });

    // The watcher runs only while this socket is open.
    fastify.get<P>("/:robotId/events", { websocket: true }, async (socket: WebSocket, req) => {
      let ws;
      try {
        ws = await manager.workspace(req.params.robotId);
      } catch {
        socket.close(1008, "unknown_robot");
        return;
      }
      const off = ws.watch((e) => {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(e));
      });
      // The client may have left while the workspace was being resolved.
      if (socket.readyState !== socket.OPEN) off();
      else socket.on("close", off);
    });
  };
}
