// The app's MCP server: the XRP tools for the user's own Codex / Claude Code
// and for the chat panel's agents (`?chat=<id>` identifies the chat).
import type { IncomingMessage, ServerResponse } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { PORT } from "../constants.js";
import type { ApprovalBroker } from "./approvals.js";
import { ToolError } from "./robots.js";
import { ImageResult, type XrpTools } from "./tools.js";

/** URL of this server, which CLIs that need a global registration are pointed at. */
export const MCP_URL = `http://127.0.0.1:${PORT}/mcp`;

const INSTRUCTIONS =
  "Tools for the user's XRP robot. Edit the robot's program files in the workspace folder (~/XRPCode/<robot slug>/), " +
  "then call upload_files before run_program (run_program uploads changed files by default). Read robot_wiring " +
  "before writing code that uses motors or sensors. The robot is slow and moves physically: keep programs bounded, " +
  "do not poll read_console faster than every 2 seconds, and call stop_program if it behaves unexpectedly. " +
  "docs_search / docs_read explain XRPLib and XRPCode.";

/** The `chat` query parameter of a request URL, or `null`. */
function chatIdOf(url: string | undefined): string | null {
  return new URL(url ?? "/", "http://127.0.0.1").searchParams.get("chat");
}

/**
 * Stateless Streamable HTTP handler. A server is built per request (cheap, no
 * I/O), which gives every request its chat id without shared state.
 * `approvals` is accepted for symmetry with the spec; approvals are enforced
 * inside the tools themselves so every caller (MCP or bridge) is covered.
 */
export function createMcpHandler(
  tools: XrpTools,
  _approvals?: ApprovalBroker,
  version = "0.1.0",
): (req: IncomingMessage, res: ServerResponse, parsedBody?: unknown) => Promise<void> {
  return async (req, res, parsedBody) => {
    const chatId = chatIdOf(req.url);
    const server = new McpServer({ name: "xrpcode", version }, { instructions: INSTRUCTIONS });
    for (const tool of tools.TOOLS) {
      server.registerTool(
        tool.name,
        {
          description: tool.description,
          inputSchema: tool.input,
          annotations: {
            readOnlyHint: tool.kind === "read",
            destructiveHint: false,
            openWorldHint: tool.name.startsWith("docs_"),
          },
        },
        async (args: Record<string, unknown>) => {
          try {
            const result = await tool.handler(args, { chatId });
            if (result instanceof ImageResult) {
              return { content: [{ type: "image" as const, data: result.data, mimeType: result.mimeType }] };
            }
            const text = typeof result === "string" ? result : JSON.stringify(result ?? null);
            return { content: [{ type: "text" as const, text }] };
          } catch (e) {
            if (e instanceof ToolError) return { isError: true, content: [{ type: "text" as const, text: e.message }] };
            throw e;
          }
        },
      );
    }
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, parsedBody);
  };
}
