// HTTP routes of Robot setup, mounted by the App shell at `/api/setup`.
import type { FastifyPluginAsync } from "fastify";
import { copyUf2 } from "./bootsel.js";

/** `devMode`: also accept firmware from the local dev servers (read on every request). */
export function setupRoutes(opts: { devMode: () => boolean }): FastifyPluginAsync {
  return async (fastify) => {
    // POST /api/setup/firmware {uf2Url}: copy the UF2 onto the BOOTSEL drive.
    fastify.post("/firmware", async (req, reply) => {
      const uf2Url = (req.body as { uf2Url?: unknown } | null)?.uf2Url;
      if (typeof uf2Url !== "string") return reply.code(400).send({ code: "bad_request" });
      try {
        await copyUf2(uf2Url, { devMode: opts.devMode() });
        return reply.code(204).send();
      } catch (e) {
        const code = (e as { code?: string }).code;
        if (code === "no_bootsel_drive") return reply.code(404).send({ code });
        if (e instanceof Error && e.message.includes("firmware-loader")) {
          return reply.code(400).send({ code: "bad_url" });
        }
        return reply.code(500).send({ code: "copy_failed", message: (e as Error).message });
      }
    });
  };
}
