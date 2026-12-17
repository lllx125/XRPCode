// HTTP routes of the Agent module, registered by the App shell at `/api/agent`.
import type { FastifyPluginAsync } from "fastify";
import type { WebSocket } from "@fastify/websocket";
import type { AgentProviderId, ApprovalDecision, ProviderInfo } from "@xrpcode/core";
import { HttpError } from "../errors.js";
import { setApiKey, deleteApiKey, validateApiKey } from "./secrets.js";
import type { AgentBridge } from "./bridge.js";
import type { ChatStore } from "./chats.js";
import type { AgentProvider } from "./providers/base.js";

const DECISIONS: ApprovalDecision[] = ["accept", "accept_for_chat", "decline"];

export interface AgentApiDeps {
  bridge: AgentBridge;
  store: ChatStore;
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

    // One-click install / update (#173). Starts the job and answers at once;
    // the page follows `installing` / `installError` in `GET /providers`.
    fastify.post<{ Params: { id: string } }>("/providers/:id/install", async (req, reply) => {
      const p = provider(req.params.id);
      if (!p.install || !(await p.status()).canInstall) throw new HttpError(400, "not_installable", `${p.label} cannot be installed from here`);
      void p.install().catch(() => undefined); // failures are reported through `installError`
      reply.status(202).send();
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

    fastify.post<{ Body: { robotId: string; provider: AgentProviderId } }>("/chats", async (req) => {
      const { robotId, provider } = req.body ?? ({} as never);
      if (!robotId || !provider || !providers[provider]) throw new HttpError(400, "bad_request", "robotId and provider are required");
      return store.create(robotId, provider);
    });

    fastify.get<{ Params: { id: string } }>("/chats/:id", async (req) => ({
      chat: await store.get(req.params.id),
      events: await store.history(req.params.id),
    }));

    fastify.patch<{ Params: { id: string }; Body: { title?: string; policy?: "ask" | "allow_robot_actions" } }>("/chats/:id", async (req) => {
      const { title, policy } = req.body ?? {};
      const patch: { title?: string; policy?: "ask" | "allow_robot_actions" } = {};
      if (typeof title === "string" && title.trim()) patch.title = title.trim().slice(0, 120);
      if (policy === "ask" || policy === "allow_robot_actions") patch.policy = policy;
      return store.update(req.params.id, patch);
    });

    fastify.delete<{ Params: { id: string } }>("/chats/:id", async (req, reply) => {
      await bridge.interrupt(req.params.id);
      await store.delete(req.params.id);
      reply.status(204).send();
    });

    fastify.post<{ Params: { id: string }; Body: { text?: string } }>("/chats/:id/messages", async (req, reply) => {
      const text = req.body?.text;
      if (typeof text !== "string" || !text.trim()) throw new HttpError(400, "bad_request", "text is required");
      await bridge.send(req.params.id, text);
      reply.status(202).send();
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
