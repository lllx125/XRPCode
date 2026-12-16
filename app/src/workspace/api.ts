/**
 * The workspace routes of the local HTTP API, mounted by the App shell at
 * `/api/workspace` (see `specs/coding-panel.md` -> "app/src/workspace/api.ts").
 * Errors are thrown and mapped by the shell's error handler.
 */
import type { FastifyPluginAsync } from "fastify";
import type { WebSocket } from "@fastify/websocket";
import type { WorkspaceEvent } from "@xrpcode/core";
import { HttpError } from "../errors.js";
import type { WorkspaceManager } from "./manager.js";
import { gitClone, gitCommitPush, gitPull, gitStatus } from "./git.js";

export interface WorkspaceRoutesOptions {
  /** Opens a folder in the OS file manager; default is Electron's `shell.openPath` (injected for tests). */
  openPath?: (path: string) => Promise<unknown>;
  /** Shows the OS folder chooser; resolves to the chosen folder or `null` (injected by `main.ts`). */
  pickFolder?: () => Promise<string | null>;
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

    // Registered before `/:robotId/...` routes; a static segment wins over a parameter anyway.
    fastify.post("/pick-folder", async () => {
      if (!opts.pickFolder) throw new HttpError(501, "not_supported", "No folder chooser in this app");
      return { path: await opts.pickFolder() };
    });

    // Git (#157): clone, then status / pull / commit+push of the robot's linked folder.
    fastify.post<{ Body: { url?: string; parent?: string } }>("/git/clone", async (req) => {
      const { url, parent } = req.body ?? {};
      if (typeof url !== "string" || !/^(https:\/\/\S+|git@[\w.-]+:\S+)$/.test(url.trim())) {
        throw new HttpError(400, "invalid_url", "Not a repository URL");
      }
      if (typeof parent !== "string" || parent === "") throw new HttpError(400, "bad_request", "parent is required");
      return { path: await gitClone(url.trim(), parent) };
    });

    fastify.get<P>("/:robotId/git", async (req) => gitStatus(await manager.path(req.params.robotId)));

    fastify.post<P>("/:robotId/git/pull", async (req) => {
      const dir = await manager.path(req.params.robotId);
      await gitPull(dir);
      return gitStatus(dir);
    });

    fastify.post<P & { Body: { message?: string } }>("/:robotId/git/push", async (req) => {
      const message = req.body?.message;
      if (typeof message !== "string" || message.trim() === "" || message.length > 200) {
        throw new HttpError(400, "bad_request", "message must be 1-200 characters");
      }
      const dir = await manager.path(req.params.robotId);
      await gitCommitPush(dir, await manager.syncDir(req.params.robotId), message);
      return gitStatus(dir);
    });

    fastify.get<P>("/:robotId", async (req) => manager.info(req.params.robotId));

    fastify.post<P & { Body: { path?: string; syncRoot?: string; create?: boolean } }>("/:robotId/link", async (req) => {
      const { path, syncRoot, create } = req.body ?? {};
      if (typeof path !== "string") throw new HttpError(400, "bad_request", "path is required");
      return manager.link(req.params.robotId, { folder: path, syncRoot, create: create === true });
    });

    fastify.post<P & { Body: { paths?: string[] } }>("/:robotId/delete-on-robot", async (req) => {
      const paths = req.body?.paths;
      if (!Array.isArray(paths) || paths.some((p) => typeof p !== "string")) {
        throw new HttpError(400, "bad_request", "paths is required");
      }
      return (await manager.workspace(req.params.robotId)).deleteOnRobot(paths);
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

    fastify.post<P & { Body: { paths?: string[]; force?: boolean } }>("/:robotId/pull", async (req) => {
      const ws = await manager.workspace(req.params.robotId);
      return ws.pull(req.body?.paths, req.body?.force === true);
    });

    fastify.post<P & { Body: { paths?: string[]; force?: boolean } }>("/:robotId/upload", async (req) => {
      const ws = await manager.workspace(req.params.robotId);
      return ws.upload(req.body?.paths, req.body?.force === true);
    });

    fastify.post<P>("/:robotId/open-folder", async (req, reply) => {
      await openPath(await manager.path(req.params.robotId));
      return reply.status(204).send();
    });

    // The watcher runs only while this socket is open. When the robot is linked to
    // another folder, a `linked` event is sent and the watcher moves to the new folder.
    fastify.get<P>("/:robotId/events", { websocket: true }, async (socket: WebSocket, req) => {
      const robotId = req.params.robotId;
      let ws;
      try {
        ws = await manager.workspace(robotId);
      } catch {
        socket.close(1008, "unknown_robot");
        return;
      }
      const send = (e: WorkspaceEvent) => {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(e));
      };
      let offWatch = ws.watch(send);
      const offLinked = manager.onLinked(robotId, (info, next) => {
        offWatch();
        offWatch = next.watch(send);
        send({ type: "linked", info });
      });
      const off = () => {
        offWatch();
        offLinked();
      };
      // The client may have left while the workspace was being resolved.
      if (socket.readyState !== socket.OPEN) off();
      else socket.on("close", off);
    });
  };
}
