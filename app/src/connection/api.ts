/**
 * The Connection routes of the local HTTP API, mounted by the App shell at
 * `/api/connection` (see `specs/connection.md` → "app/src/connection/api.ts").
 *
 * Errors are thrown and turned into `{code, message}` bodies by the App
 * shell's error handler. Request bodies are never logged (an `exec` body may
 * carry a Wi-Fi password).
 */

import type { FastifyPluginAsync } from "fastify";
import type { WebSocket } from "@fastify/websocket";
import { decodeXppPayload, encodeXpp, type TransportKind, type XppMessage } from "@xrpcode/core";
import { HttpError } from "../errors.js";
import type { ConnectionManager, ManagedSession } from "./manager.js";

const KINDS: TransportKind[] = ["usb", "wifi", "bluetooth"];

function toHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

/** Decodes one hex-encoded XPP frame (`AA 55 type len payload 55 AA`), or `null` if malformed. */
export function decodeXppHex(hex: string): XppMessage | null {
  if (typeof hex !== "string" || !/^([0-9a-fA-F]{2})*$/.test(hex)) return null;
  const b = new Uint8Array(Buffer.from(hex, "hex"));
  if (b.length < 6 || b[0] !== 0xaa || b[1] !== 0x55) return null;
  const len = b[3];
  if (b.length !== len + 6 || b[4 + len] !== 0x55 || b[5 + len] !== 0xaa) return null;
  return decodeXppPayload(b[2], b.subarray(4, 4 + len));
}

/** Converts a WebSocket message payload to bytes. */
function toBytes(data: unknown): Uint8Array {
  if (Array.isArray(data)) return new Uint8Array(Buffer.concat(data as Buffer[]));
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(data as Buffer);
}

export function connectionRoutes(manager: ConnectionManager): FastifyPluginAsync {
  return async (fastify) => {
    /** The connected session of `id`, or 404. */
    const sessionOf = (id: string): ManagedSession => {
      const s = manager.session(id);
      if (!s) throw new HttpError(404, "not_connected", `Robot ${id} is not connected`);
      return s;
    };
    /** The current summary of a robot id (after connect/switch). */
    const summaryOf = (id: string) => {
      const s = manager.summaries().find((x) => x.id === id);
      if (!s) throw new HttpError(404, "unknown_robot", `Unknown robot: ${id}`);
      return s;
    };
    const queryPath = (q: unknown): string => {
      const path = (q as { path?: unknown } | null)?.path;
      if (typeof path !== "string" || !path) throw new HttpError(400, "bad_request", "Missing path");
      return path;
    };
    const parseKind = (v: unknown, allowNull: boolean): TransportKind | null | undefined => {
      if (v === undefined) return undefined;
      if (v === null && allowNull) return null;
      if (typeof v === "string" && (KINDS as string[]).includes(v)) return v as TransportKind;
      throw new HttpError(400, "bad_request", `Invalid transport: ${String(v)}`);
    };

    // -- listing and events -------------------------------------------------

    fastify.get("/robots", async () => manager.summaries());

    let eventSubscribers = 0;
    fastify.get("/events", { websocket: true }, (socket: WebSocket) => {
      eventSubscribers++;
      if (eventSubscribers === 1) manager.discovery.setActive(true);
      socket.send(JSON.stringify({ type: "robots", robots: manager.summaries() }));
      const off = manager.addListener((e) => {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(e));
      });
      socket.on("close", () => {
        off();
        eventSubscribers--;
        if (eventSubscribers === 0) manager.discovery.setActive(false);
      });
    });

    // -- connection ---------------------------------------------------------

    fastify.post<{ Params: { key: string }; Body: { transport?: unknown; takeover?: unknown } | undefined }>(
      "/robots/:key/connect",
      async (req) => {
        const body = req.body ?? {};
        const transport = parseKind(body.transport, false) ?? undefined;
        const session = await manager.connect(req.params.key, { transport, takeover: body.takeover === true });
        return summaryOf(session.robotId);
      },
    );

    fastify.post<{ Params: { id: string } }>("/robots/:id/disconnect", async (req, reply) => {
      await manager.disconnect(req.params.id);
      return reply.status(204).send();
    });

    fastify.post<{ Params: { id: string }; Body: { transport?: unknown } | undefined }>(
      "/robots/:id/switch",
      async (req) => {
        const transport = parseKind(req.body?.transport ?? null, true) ?? null;
        return manager.switch(req.params.id, transport);
      },
    );

    // Take the controller lease from another device (#131), over any transport.
    fastify.post<{ Params: { id: string } }>("/robots/:id/take-over", async (req) => manager.takeOver(req.params.id));

    // -- robot commands -----------------------------------------------------

    fastify.get<{ Params: { id: string }; Querystring: { refresh?: string } }>("/robots/:id/info", async (req) => {
      const s = sessionOf(req.params.id);
      return req.query.refresh === "1" ? s.refreshInfo() : s.info();
    });

    // The code is never logged: only Fastify's default request line (no body) is.
    fastify.post<{ Params: { id: string }; Body: { code?: unknown; timeoutMs?: unknown } }>(
      "/robots/:id/exec",
      async (req) => {
        const { code, timeoutMs } = req.body ?? {};
        if (typeof code !== "string") throw new HttpError(400, "bad_request", "Missing code");
        return sessionOf(req.params.id).exec(code, typeof timeoutMs === "number" ? timeoutMs : undefined);
      },
    );

    // Output streams to console subscribers through `onRunOutput`.
    fastify.post<{ Params: { id: string }; Body: { path?: unknown } }>("/robots/:id/run", async (req) => {
      const path = req.body?.path;
      if (typeof path !== "string" || !path) throw new HttpError(400, "bad_request", "Missing path");
      return sessionOf(req.params.id).run(path, () => undefined);
    });

    fastify.post<{ Params: { id: string } }>("/robots/:id/stop", async (req, reply) => {
      await sessionOf(req.params.id).stop();
      return reply.status(204).send();
    });

    fastify.post<{ Params: { id: string } }>("/robots/:id/identify", async (req, reply) => {
      await sessionOf(req.params.id).identify();
      return reply.status(204).send();
    });

    // -- files --------------------------------------------------------------

    fastify.get<{ Params: { id: string } }>("/robots/:id/files", async (req) =>
      sessionOf(req.params.id).listDir(queryPath(req.query)),
    );

    fastify.get<{ Params: { id: string } }>("/robots/:id/file", async (req, reply) => {
      const data = await sessionOf(req.params.id).readFile(queryPath(req.query));
      return reply.type("application/octet-stream").send(Buffer.from(data));
    });

    fastify.put<{ Params: { id: string } }>("/robots/:id/file", async (req, reply) => {
      const path = queryPath(req.query);
      const body = req.body;
      const data =
        body instanceof Uint8Array ? new Uint8Array(body) : typeof body === "string" ? Buffer.from(body) : null;
      if (!data) throw new HttpError(400, "bad_request", "Expected a raw application/octet-stream body");
      await sessionOf(req.params.id).writeFile(path, data);
      return reply.status(204).send();
    });

    fastify.post<{ Params: { id: string }; Body: { src?: unknown; dst?: unknown } }>(
      "/robots/:id/rename",
      async (req, reply) => {
        const { src, dst } = req.body ?? {};
        if (typeof src !== "string" || typeof dst !== "string") {
          throw new HttpError(400, "bad_request", "Missing src or dst");
        }
        await sessionOf(req.params.id).rename(src, dst);
        return reply.status(204).send();
      },
    );

    fastify.delete<{ Params: { id: string } }>("/robots/:id/file", async (req, reply) => {
      await sessionOf(req.params.id).remove(queryPath(req.query));
      return reply.status(204).send();
    });

    fastify.post<{ Params: { id: string }; Body: { path?: unknown } }>("/robots/:id/mkdir", async (req, reply) => {
      await sessionOf(req.params.id).mkdir(queryPath(req.body));
      return reply.status(204).send();
    });

    // -- console ------------------------------------------------------------

    fastify.get<{ Params: { id: string } }>("/robots/:id/console", { websocket: true }, (socket: WebSocket, req) => {
      const robotId = req.params.id;
      const offs: (() => void)[] = [];
      let session: ManagedSession | null = null;

      const send = (data: Uint8Array | string) => {
        if (socket.readyState === socket.OPEN) socket.send(data);
      };
      /** Subscribes this socket to the robot's (persistent) ManagedSession. */
      const attach = (s: ManagedSession) => {
        if (session) return;
        session = s;
        offs.push(
          s.onConsole((d) => send(d)),
          s.onRunOutput((d) => send(d)),
          s.onXpp((msg) => send(JSON.stringify({ type: "xpp", hex: toHex(encodeXpp(msg)) }))),
          s.onXppActive((active) => send(JSON.stringify({ type: "xpp_active", active }))),
        );
      };
      const existing = manager.managedSession(robotId);
      if (existing) attach(existing);
      else
        offs.push(
          manager.onSession((id, s) => {
            if (id === robotId) attach(s);
          }),
        );

      socket.on("message", (data: unknown, isBinary: boolean) => {
        if (!session) return;
        if (isBinary) {
          void session.consoleWrite(toBytes(data)).catch(() => undefined);
          return;
        }
        // Text frames: JSON control messages.
        try {
          const msg = JSON.parse(Buffer.from(toBytes(data)).toString("utf8")) as { type?: string; hex?: string };
          if (msg.type === "xpp" && typeof msg.hex === "string") {
            const xpp = decodeXppHex(msg.hex);
            if (xpp) void session.sendXpp(xpp).catch(() => undefined);
          }
        } catch {
          // Ignore malformed text frames.
        }
      });
      socket.on("close", () => offs.forEach((off) => off()));
    });
  };
}
