// "Use in Claude Code / Codex / Antigravity" (#180): registers the app's MCP server in the user's
// own agent, so it can drive the robots from its terminal or app with the user's subscription.
import { homedir } from "node:os";
import type { AgentProviderId } from "@xrpcode/core";
import { HttpError } from "../errors.js";
import { runToEnd } from "./installers.js";
import { MCP_URL } from "./mcp-server.js";
import { findCli, findCodex, spawnCli } from "./spawn-cli.js";

/** Name of the MCP server in every agent's settings. */
const SERVER = "xrpcode";
const TIMEOUT_MS = 30_000;

/** The arguments of each agent's own `mcp` commands. */
const COMMANDS: Record<AgentProviderId, { show: string[]; add: string[]; remove: string[] }> = {
  claude: {
    show: ["mcp", "get", SERVER],
    add: ["mcp", "add", "--transport", "http", "--scope", "user", SERVER, MCP_URL],
    remove: ["mcp", "remove", "--scope", "user", SERVER],
  },
  codex: {
    show: ["mcp", "get", SERVER],
    add: ["mcp", "add", SERVER, "--url", MCP_URL],
    remove: ["mcp", "remove", SERVER],
  },
  antigravity: {
    show: ["mcp", "list"],
    add: ["mcp", "add", SERVER, MCP_URL],
    remove: ["mcp", "remove", SERVER],
  },
};

export interface ExternalDeps {
  /** Path of the agent's CLI, or `null` when it is not installed. */
  find(id: AgentProviderId): Promise<string | null>;
  run(path: string, args: string[]): Promise<{ code: number | null; output: string }>;
}

export class ExternalAgents {
  constructor(private readonly deps: ExternalDeps) {}

  static create(settings: { codexPath: string | null }): ExternalAgents {
    return new ExternalAgents({
      find: async (id) => {
        if (id === "codex") return (await findCodex(settings.codexPath))?.path ?? null;
        return findCli(id === "claude" ? "claude" : "agy");
      },
      // From the home folder, so a project's own settings are not mistaken for the user's.
      run: (path, args) => runToEnd(spawnCli, path, args, { cwd: homedir(), windowsHide: true }, TIMEOUT_MS),
    });
  }

  /** Whether the agent knows this app's MCP server. */
  async registered(id: AgentProviderId): Promise<boolean> {
    const path = await this.deps.find(id);
    if (!path) return false;
    const { code, output } = await this.deps.run(path, COMMANDS[id].show);
    if (code !== 0) return false;
    // `agy mcp list` may not print addresses; the others do, and an old address does not count.
    return id === "antigravity" ? output.includes(SERVER) : output.includes(MCP_URL);
  }

  async add(id: AgentProviderId): Promise<void> {
    // An entry with an old address makes `claude mcp add` fail; without an entry this does nothing.
    await this.command(id, COMMANDS[id].remove);
    const { code, output } = await this.command(id, COMMANDS[id].add);
    if (code !== 0) throw failed(output);
  }

  async remove(id: AgentProviderId): Promise<void> {
    const { code, output } = await this.command(id, COMMANDS[id].remove);
    // Already gone is fine; anything else that left it registered is an error.
    if (code !== 0 && (await this.registered(id))) throw failed(output);
  }

  private async command(id: AgentProviderId, args: string[]): Promise<{ code: number | null; output: string }> {
    const path = await this.deps.find(id);
    if (!path) throw new HttpError(400, "not_installed", "Install the agent first");
    return this.deps.run(path, args);
  }
}

function failed(output: string): HttpError {
  return new HttpError(502, "external_failed", output.trim().slice(-300) || "The agent's command failed");
}
