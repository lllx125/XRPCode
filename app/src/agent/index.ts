// Agent module entry: wires the tools, MCP endpoint, chat store, providers and routes.
import type { IncomingMessage, ServerResponse } from "node:http";
import type { FastifyPluginAsync } from "fastify";
import { ApprovalBroker } from "./approvals.js";
import { AgentBridge, externalInstructions } from "./bridge.js";
import { ExternalAgents } from "./external.js";
import { agentRoutes } from "./api.js";
import { ChatStore } from "./chats.js";
import { ConsoleLog } from "./console-log.js";
import { DocsClient } from "./docs-client.js";
import { createMcpHandler } from "./mcp-server.js";
import { ClaudeProvider } from "./providers/claude.js";
import { CodexProvider } from "./providers/codex.js";
import { AntigravityProvider } from "./providers/antigravity.js";
import { canInstallAntigravity, cliVersion, installAntigravity } from "./installers.js";
import { MCP_URL } from "./mcp-server.js";
import { PageBridge } from "./pages.js";
import type { ManagerPort, WorkspacesPort } from "./robots.js";
import { XrpTools } from "./tools.js";
import { WEBSITE_ORIGIN } from "../constants.js";

export interface AgentModule {
  routes: FastifyPluginAsync;
  mcpHandler(req: IncomingMessage, res: ServerResponse, parsedBody: unknown): Promise<void>;
  close(): Promise<void>;
}

/** The parts of the App shell's dependencies that Agent needs (typed loosely: the shell's own types are narrower). */
export interface AgentDeps {
  manager: unknown;
  workspaces: unknown;
  settings: { codexPath: string | null };
  version?: string;
}

export function createAgent(deps: AgentDeps): AgentModule {
  const manager = deps.manager as ManagerPort;
  const workspaces = deps.workspaces as WorkspacesPort;
  const version = deps.version ?? "0.1.0";

  const store = new ChatStore();
  const pages = new PageBridge();
  const approvals = new ApprovalBroker(store, pages);
  const tools = new XrpTools(manager, workspaces, new ConsoleLog(manager), new DocsClient(WEBSITE_ORIGIN), approvals, store, pages);
  const providers = {
    codex: CodexProvider.create(deps.settings, version),
    claude: new ClaudeProvider(),
    antigravity: createAntigravity(version),
  };
  const bridge = new AgentBridge(store, providers, approvals, workspaces, manager);

  return {
    routes: agentRoutes({ bridge, store, providers, pages, external: ExternalAgents.create(deps.settings) }),
    mcpHandler: createMcpHandler(tools, externalInstructions(), version),
    close: () => bridge.close(),
  };
}

/**
 * Antigravity (#171) plus its one-click installer (#173). The provider itself only reads
 * the job state; `install()` runs Google's installer (or `agy update`) and records the
 * outcome so `GET /providers` can show "Installing…" or the error.
 */
function createAntigravity(version: string): AntigravityProvider {
  const job = { installing: false, installError: null as string | null };
  const provider = new AntigravityProvider({
    deps: {
      mcpUrl: MCP_URL,
      cliVersion,
      version,
      canInstall: canInstallAntigravity(),
      installJob: () => ({ ...job }),
    },
  });
  // `install` is optional on AgentProvider; api.ts calls it for POST /providers/antigravity/install.
  // It must never reject: failures are reported through `installError`.
  (provider as AntigravityProvider & { install(): Promise<void> }).install = async () => {
    job.installing = true;
    job.installError = null;
    try {
      await installAntigravity();
    } catch (err) {
      job.installError = err instanceof Error ? err.message : String(err);
    } finally {
      job.installing = false;
    }
  };
  return provider;
}
