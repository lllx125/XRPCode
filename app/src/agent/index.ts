// Agent module entry: wires the tools, MCP endpoint, chat store, providers and routes.
import type { IncomingMessage, ServerResponse } from "node:http";
import type { FastifyPluginAsync } from "fastify";
import { ApprovalBroker } from "./approvals.js";
import { AgentBridge } from "./bridge.js";
import { agentRoutes } from "./api.js";
import { ChatStore } from "./chats.js";
import { ConsoleLog } from "./console-log.js";
import { DocsClient } from "./docs-client.js";
import { Integrations } from "./integrations.js";
import { createMcpHandler } from "./mcp-server.js";
import { ClaudeProvider } from "./providers/claude.js";
import { CodexProvider } from "./providers/codex.js";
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
  /** Opens a URL in the user's browser; defaults to Electron's `shell.openExternal`. */
  openExternal?: (url: string) => Promise<void>;
  version?: string;
}

async function electronOpen(url: string): Promise<void> {
  const { shell } = await import("electron");
  await shell.openExternal(url);
}

export function createAgent(deps: AgentDeps): AgentModule {
  const manager = deps.manager as ManagerPort;
  const workspaces = deps.workspaces as WorkspacesPort;
  const version = deps.version ?? "0.1.0";

  const store = new ChatStore();
  const approvals = new ApprovalBroker(store);
  const tools = new XrpTools(manager, workspaces, new ConsoleLog(manager), new DocsClient(WEBSITE_ORIGIN), approvals);
  const providers = {
    codex: CodexProvider.create(deps.settings, deps.openExternal ?? electronOpen, version),
    claude: new ClaudeProvider(),
  };
  const bridge = new AgentBridge(store, providers, approvals, workspaces, manager);
  const integrations = new Integrations({ codexPath: () => deps.settings.codexPath });

  return {
    routes: agentRoutes({ bridge, store, providers, integrations }),
    mcpHandler: createMcpHandler(tools, approvals, version),
    close: () => bridge.close(),
  };
}
