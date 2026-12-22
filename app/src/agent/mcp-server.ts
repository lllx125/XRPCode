// The app's MCP server: the XRP tools for the user's own Codex / Claude Code
// and for the chat panel's agents (`?chat=<id>` identifies the chat).
import type { IncomingMessage, ServerResponse } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { PORT } from "../constants.js";
import { ToolError } from "./robots.js";
import { ImageResult, type XrpTools } from "./tools.js";

/** URL of this server, which CLIs that need a global registration are pointed at. */
export const MCP_URL = `http://127.0.0.1:${PORT}/mcp`;

/** The `chat` query parameter of a request URL, or `null`. */
function chatIdOf(url: string | undefined): string | null {
  return new URL(url ?? "/", "http://127.0.0.1").searchParams.get("chat");
}

/** The program behind a request without a chat, from its `User-Agent` header (#180). */
export function agentName(userAgent: string | undefined): string {
  if (/claude/i.test(userAgent ?? "")) return "Claude Code";
  if (/codex/i.test(userAgent ?? "")) return "Codex";
  if (/antigravity|\bagy\b/i.test(userAgent ?? "")) return "Antigravity";
  return "An AI agent";
}

/**
 * Stateless Streamable HTTP handler. A server is built per request (cheap, no
 * I/O), which gives every request its chat id without shared state. Approvals are
 * enforced inside the tools. `instructions` guide agents outside the website; chat
 * agents already have theirs.
 */
export function createMcpHandler(
  tools: XrpTools,
  instructions: string,
  version = "0.1.0",
): (req: IncomingMessage, res: ServerResponse, parsedBody?: unknown) => Promise<void> {
  return async (req, res, parsedBody) => {
    const chatId = chatIdOf(req.url);
    const server = new McpServer({ name: "xrpcode", version }, chatId === null ? { instructions } : {});
    // Tells a waiting approval that nobody waits for the result any more.
    const closed = new AbortController();
    const context = { chatId, agent: agentName(req.headers["user-agent"]), signal: closed.signal };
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
            const result = await tool.handler(args, context);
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
      closed.abort();
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, parsedBody);
  };
}
