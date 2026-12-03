// "Use your own Codex / Claude Code": registers the XRPCode MCP server with the user's CLIs.
import type { CliIntegration, IntegrationsInfo } from "@xrpcode/core";
import { HttpError } from "../errors.js";
import { PORT } from "../constants.js";
import { findCli, spawnCli } from "./spawn-cli.js";

export const MCP_URL = `http://127.0.0.1:${PORT}/mcp`;

export type Cli = "codex" | "claude";

/** Arguments (after the executable) of each management command. */
const ARGS = {
  codex: {
    list: ["mcp", "list"],
    register: ["mcp", "add", "xrpcode", "--url", MCP_URL],
    unregister: ["mcp", "remove", "xrpcode"],
  },
  claude: {
    list: ["mcp", "list"],
    register: ["mcp", "add", "--transport", "http", "--scope", "user", "xrpcode", MCP_URL],
    unregister: ["mcp", "remove", "--scope", "user", "xrpcode"],
  },
} as const;

/** Runs a command without a shell; resolves with its output and exit code. */
export interface RunResult {
  code: number | null;
  output: string;
}
export type Runner = (path: string, args: readonly string[]) => Promise<RunResult>;

/** Default runner: `spawnCli` with a 30 s timeout. */
const run: Runner = (path, args) =>
  new Promise((resolve) => {
    const child = spawnCli(path, [...args], { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout?.on("data", (d) => (output += d));
    child.stderr?.on("data", (d) => (output += d));
    const timer = setTimeout(() => child.kill(), 30_000);
    child.on("error", () => resolve({ code: null, output }));
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });

export class Integrations {
  constructor(
    private readonly opts: {
      codexPath(): string | null;
      find?: typeof findCli;
      run?: Runner;
    },
  ) {}

  private find(cli: Cli): Promise<string | null> {
    return (this.opts.find ?? findCli)(cli, cli === "codex" ? this.opts.codexPath() : null);
  }

  private async one(cli: Cli): Promise<CliIntegration> {
    const path = await this.find(cli);
    if (!path) return { installed: false, registered: false };
    const r = await (this.opts.run ?? run)(path, ARGS[cli].list);
    return { installed: true, registered: r.output.includes("xrpcode") && r.output.includes(MCP_URL) };
  }

  async status(): Promise<{ codex: CliIntegration; claude: CliIntegration }> {
    const [codex, claude] = await Promise.all([this.one("codex"), this.one("claude")]);
    return { codex, claude };
  }

  private async exec(cli: Cli, which: "register" | "unregister"): Promise<void> {
    const path = await this.find(cli);
    if (!path) throw new HttpError(412, "cli_not_installed", `${cli} is not installed`);
    const r = await (this.opts.run ?? run)(path, ARGS[cli][which]);
    if (r.code !== 0) throw new HttpError(502, "cli_failed", r.output.trim().slice(-300) || `${cli} failed`);
  }

  register(cli: Cli): Promise<void> {
    return this.exec(cli, "register");
  }

  unregister(cli: Cli): Promise<void> {
    return this.exec(cli, "unregister");
  }

  /** The same commands as text, for users who prefer to run them themselves. */
  commands(): { codex: string; claude: string } {
    return { codex: `codex ${ARGS.codex.register.join(" ")}`, claude: `claude ${ARGS.claude.register.join(" ")}` };
  }

  async info(): Promise<IntegrationsInfo> {
    return { ...(await this.status()), commands: this.commands(), mcpUrl: MCP_URL };
  }
}
