// HTTP routes of the Agent module, registered by the App shell at `/api/agent`.
import type { FastifyPluginAsync } from "fastify";
import type { WebSocket } from "@fastify/websocket";
import type { ApprovalDecision, ProviderInfo } from "@xrpcode/core";
import { HttpError } from "../errors.js";
import { setApiKey, deleteApiKey, validateApiKey } from "./secrets.js";
import type { AgentBridge } from "./bridge.js";
import type { ChatStore } from "./chats.js";
import type { Cli, Integrations } from "./integrations.js";
import type { CodexProvider } from "./providers/codex.js";
import type { ClaudeProvider } from "./providers/claude.js";

const DECISIONS: ApprovalDecision[] = ["accept", "accept_for_chat", "decline"];

export interface AgentApiDeps {
  bridge: AgentBridge;
  store: ChatStore;
  providers: { codex: CodexProvider; claude: ClaudeProvider };
  integrations: Integrations;
  /** Replaceable for tests. */
  validateKey?: (key: string) => Promise<boolean>;
}

export function agentRoutes(deps: AgentApiDeps): FastifyPluginAsync {
  const { bridge, store, providers, integrations } = deps;
  const validateKey = deps.validateKey ?? ((k: string) => validateApiKey(k));

  return async (fastify) => {
    fastify.get("/providers", async (): Promise<ProviderInfo[]> => {
      return Promise.all(
        [providers.codex, providers.claude].map(async (p) => ({ id: p.id, label: p.label, ...(await p.status()) })),
      );
    });

    fastify.post<{ Body: { apiKey?: string } | null }>("/providers/codex/login", async (req) => {
      return providers.codex.login({ apiKey: req.body?.apiKey });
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

    fastify.post<{ Body: { robotId: string; provider: "codex" | "claude" } }>("/chats", async (req) => {
      const { robotId, provider } = req.body ?? ({} as never);
      if (!robotId || !(provider === "codex" || provider === "claude")) throw new HttpError(400, "bad_request", "robotId and provider are required");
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

    fastify.get("/integrations", () => integrations.info());

    const cliParam = (v: string): Cli => {
      if (v !== "codex" && v !== "claude") throw new HttpError(404, "unknown_cli", "Unknown CLI");
      return v;
    };
    fastify.post<{ Params: { cli: string } }>("/integrations/:cli/register", async (req, reply) => {
      await integrations.register(cliParam(req.params.cli));
      reply.status(204).send();
    });
    fastify.post<{ Params: { cli: string } }>("/integrations/:cli/unregister", async (req, reply) => {
      await integrations.unregister(cliParam(req.params.cli));
      reply.status(204).send();
    });
  };
}
