// HTTP routes of the Agent module, registered by the App shell at `/api/agent`.
import { readFile } from "node:fs/promises";
import type { FastifyPluginAsync } from "fastify";
import type { WebSocket } from "@fastify/websocket";
import { MAX_IMAGES, type AgentModel, type AgentProviderId, type ApprovalDecision, type Chat, type ImageUpload, type ProviderInfo } from "@xrpcode/core";
import { HttpError } from "../errors.js";
import { setApiKey, deleteApiKey, validateApiKey } from "./secrets.js";
import type { AgentBridge } from "./bridge.js";
import type { ChatStore } from "./chats.js";
import type { ExternalAgents } from "./external.js";
import type { PageBridge } from "./pages.js";
import type { AgentProvider } from "./providers/base.js";

const DECISIONS: ApprovalDecision[] = ["accept", "accept_for_chat", "decline"];

/** Room for four 5 MB images in base64. */
const MESSAGE_BODY_LIMIT = 30 * 1024 * 1024;

export interface AgentApiDeps {
  bridge: AgentBridge;
  store: ChatStore;
  /** Open robot pages (#189); absent in tests that do not need them. */
  pages?: PageBridge;
  /** Registration in the user's own agents (#180); absent in tests that do not need it. */
  external?: ExternalAgents;
  /** Every provider by id; Antigravity is present once it is wired in. */
  providers: Partial<Record<AgentProviderId, AgentProvider>>;
  /** Replaceable for tests. */
  validateKey?: (key: string) => Promise<boolean>;
}

export function agentRoutes(deps: AgentApiDeps): FastifyPluginAsync {
  const { bridge, store, providers } = deps;
  /** Display order of `GET /providers`. */
  const ORDER: AgentProviderId[] = ["codex", "claude", "antigravity"];
  const listed = (): AgentProvider[] => ORDER.flatMap((id) => (providers[id] ? [providers[id]] : []));
  const provider = (id: string): AgentProvider => {
    const p = providers[id as AgentProviderId];
    if (!p) throw new HttpError(404, "unknown_provider", "Unknown provider");
    return p;
  };
  const validateKey = deps.validateKey ?? ((k: string) => validateApiKey(k));

  return async (fastify) => {
    fastify.get("/providers", async (): Promise<ProviderInfo[]> => Promise.all(listed().map((p) => p.status())));

    // Models the user can pick (#181). Unknown or unreadable = no menu, never an error.
    fastify.get<{ Params: { id: string } }>("/providers/:id/models", async (req): Promise<AgentModel[]> => {
      return (await provider(req.params.id).models?.().catch(() => [])) ?? [];
    });

    // One-click install / update (#173). Starts the job and answers at once;
    // the page follows `installing` / `installError` in `GET /providers`.
    fastify.post<{ Params: { id: string } }>("/providers/:id/install", async (req, reply) => {
      const p = provider(req.params.id);
      if (!p.install || !(await p.status()).canInstall) throw new HttpError(400, "not_installable", `${p.label} cannot be installed from here`);
      void p.install().catch(() => undefined); // failures are reported through `installError`
      reply.status(202).send();
    });

    // "Use in Claude Code / Codex / Antigravity" (#180): the MCP server in the user's own agent.
    const external = (id: string): { agents: ExternalAgents; id: AgentProviderId } => {
      if (!deps.external) throw new HttpError(400, "not_supported", "Not available");
      return { agents: deps.external, id: provider(id).id };
    };
    fastify.get<{ Params: { id: string } }>("/providers/:id/external", async (req) => {
      const { agents, id } = external(req.params.id);
      return { registered: await agents.registered(id) };
    });
    fastify.post<{ Params: { id: string } }>("/providers/:id/external", async (req, reply) => {
      const { agents, id } = external(req.params.id);
      await agents.add(id);
      reply.status(204).send();
    });
    fastify.delete<{ Params: { id: string } }>("/providers/:id/external", async (req, reply) => {
      const { agents, id } = external(req.params.id);
      await agents.remove(id);
      reply.status(204).send();
    });

    // Sign-in. Codex: `{verificationUrl, userCode}` (device code) or, with
    // `{apiKey}`, `{}`; Antigravity: `{}` (the app runs `agy login`).
    fastify.post<{ Params: { id: string }; Body: { apiKey?: string } | null }>("/providers/:id/login", async (req) => {
      const p = provider(req.params.id);
      if (!p.login) throw new HttpError(400, "not_supported", `${p.label} has no sign-in button; use its API key`);
      return p.login({ apiKey: req.body?.apiKey });
    });

    fastify.post<{ Params: { id: string } }>("/providers/:id/login/cancel", async (req, reply) => {
      await provider(req.params.id).cancelLogin?.();
      reply.status(204).send();
    });

    fastify.post<{ Body: { apiKey?: string } }>("/providers/claude/api-key", async (req, reply) => {
      const key = req.body?.apiKey?.trim();
      if (!key) throw new HttpError(400, "invalid_api_key", "Enter your Anthropic API key");
      if (!(await validateKey(key))) throw new HttpError(400, "invalid_api_key", "Anthropic did not accept this API key");
      await setApiKey(key);
      reply.status(204).send();
    });

    fastify.delete("/providers/claude/api-key", async (_req, reply) => {
      await deleteApiKey();
      reply.status(204).send();
    });

    fastify.get<{ Querystring: { robotId?: string } }>("/chats", async (req) => store.list(req.query.robotId ?? ""));

    fastify.post<{ Body: { robotId: string; provider: AgentProviderId; model?: string | null } }>("/chats", async (req) => {
      const { robotId, provider, model } = req.body ?? ({} as never);
      if (!robotId || !provider || !providers[provider]) throw new HttpError(400, "bad_request", "robotId and provider are required");
      return store.create(robotId, provider, typeof model === "string" && model ? model : null);
    });

    fastify.get<{ Params: { id: string } }>("/chats/:id", async (req) => ({
      chat: await store.get(req.params.id),
      events: await store.history(req.params.id),
    }));

    fastify.patch<{ Params: { id: string }; Body: Partial<Pick<Chat, "title" | "policy" | "model">> }>("/chats/:id", async (req) => {
      const { title, policy, model } = req.body ?? {};
      const patch: Partial<Pick<Chat, "title" | "policy" | "model">> = {};
      if (typeof title === "string" && title.trim()) patch.title = title.trim().slice(0, 120);
      if (policy === "ask" || policy === "allow_robot_actions") patch.policy = policy;
      if (model === null || typeof model === "string") patch.model = model || null;
      return store.update(req.params.id, patch);
    });

    fastify.delete<{ Params: { id: string } }>("/chats/:id", async (req, reply) => {
      await bridge.interrupt(req.params.id);
      await store.delete(req.params.id);
      reply.status(204).send();
    });

    fastify.post<{ Params: { id: string }; Body: { text?: string; images?: ImageUpload[] } }>(
      "/chats/:id/messages",
      { bodyLimit: MESSAGE_BODY_LIMIT },
      async (req, reply) => {
        const text = req.body?.text ?? "";
        const images = req.body?.images ?? [];
        if (typeof text !== "string" || !Array.isArray(images) || (!text.trim() && images.length === 0)) throw new HttpError(400, "bad_request", "text is required");
        if (images.length > MAX_IMAGES) throw new HttpError(400, "bad_request", `A message can have at most ${MAX_IMAGES} images`);
        await bridge.send(req.params.id, text, images);
        reply.status(202).send();
      },
    );

    // An image of a message (#193), as raw bytes: the page knows its type from the event.
    fastify.get<{ Params: { id: string; name: string } }>("/chats/:id/images/:name", async (req, reply) => {
      const { id, name } = req.params;
      await store.get(id);
      const bytes = await readFile(store.imagePath(id, name)).catch(() => {
        throw new HttpError(404, "unknown_image", "Unknown image");
      });
      return reply.type("application/octet-stream").send(bytes);
    });

    fastify.post<{ Params: { id: string } }>("/chats/:id/interrupt", async (req, reply) => {
      await bridge.interrupt(req.params.id);
      reply.status(204).send();
    });

    fastify.post<{ Params: { requestId: string }; Body: { decision?: ApprovalDecision } }>("/approvals/:requestId", async (req, reply) => {
      const decision = req.body?.decision;
      if (!decision || !DECISIONS.includes(decision)) throw new HttpError(400, "bad_request", "decision must be accept, accept_for_chat or decline");
      await bridge.resolve(req.params.requestId, decision);
      reply.status(204).send();
    });

    fastify.get<{ Params: { robotId: string } }>("/pages/:robotId", { websocket: true }, (socket: WebSocket, req) => {
      if (!deps.pages || !/^[0-9a-f]{16}$/.test(req.params.robotId)) return socket.close(4404, "unknown_robot");
      deps.pages.attach(req.params.robotId, socket);
    });

    fastify.get<{ Params: { id: string } }>("/chats/:id/events", { websocket: true }, async (socket: WebSocket, req) => {
      try {
        await store.get(req.params.id);
      } catch {
        socket.close(4404, "unknown_chat");
        return;
      }
      bridge.subscribe(req.params.id, socket);
    });
  };
}
