// Request filtering for the local server: any local program or web page could
// otherwise drive the robot, so only the XRPCode website may call the API.
import type { FastifyReply, FastifyRequest } from "fastify";
import { DEV_ORIGINS, PORT, WEBSITE_ORIGIN } from "./constants.js";
import type { Settings } from "./settings.js";

/** True when dev origins are enabled by settings or by `XRPCODE_DEV=1`. */
export function devEnabled(settings: Settings): boolean {
  return settings.devMode || process.env.XRPCODE_DEV === "1";
}

/** The browser origins allowed to call `/api/*`. */
export function allowedOrigins(settings: Settings): Set<string> {
  const origins = new Set<string>([WEBSITE_ORIGIN, ...settings.extraOrigins]);
  if (devEnabled(settings)) for (const o of DEV_ORIGINS) origins.add(o);
  return origins;
}

/** Host header values we answer to (anything else may be DNS rebinding). */
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);

/**
 * Fastify `onRequest` hook for the root instance (it also runs before
 * WebSocket upgrades, so refused upgrades never complete the handshake).
 */
export function securityHook(settings: Settings) {
  return async function security(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    // 1. Host check (DNS-rebinding protection) applies to every path.
    if (!ALLOWED_HOSTS.has(request.headers.host ?? "")) {
      return reply.status(421).send({ code: "bad_host", message: "Misdirected request" });
    }

    const path = request.url.split("?")[0];
    const origin = request.headers.origin;

    // 2. /mcp is for local MCP clients only. Browsers always send Origin on
    //    cross-origin requests, so any Origin (even the website's) is refused.
    if (path === "/mcp" || path.startsWith("/mcp/")) {
      if (origin !== undefined) return reply.status(403).send({ code: "forbidden_origin", message: "Origin not allowed" });
      return;
    }

    // 3. Everything under /api/ needs an allowed Origin.
    if (!path.startsWith("/api/")) return;
    if (origin === undefined || !allowedOrigins(settings).has(origin)) {
      return reply.status(403).send({ code: "forbidden_origin", message: "Origin not allowed" });
    }

    // 4. CORS (+ Chrome Private/Local Network Access) for the allowed origin.
    void reply.header("Access-Control-Allow-Origin", origin);
    void reply.header("Vary", "Origin");
    void reply.header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    void reply.header("Access-Control-Allow-Headers", "Content-Type");
    if (request.method === "OPTIONS") {

      if (request.headers["access-control-request-private-network"] === "true") {
        void reply.header("Access-Control-Allow-Private-Network", "true");
      }
      return reply.status(204).send();
    }
  };
}
