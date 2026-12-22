import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentEvent, ExternalApproval } from "@xrpcode/core";
import { ApprovalBroker } from "../../../app/src/agent/approvals";
import { ChatStore } from "../../../app/src/agent/chats";
import { agentName, createMcpHandler } from "../../../app/src/agent/mcp-server";
import { ImageResult, XrpTools } from "../../../app/src/agent/tools";

let app: FastifyInstance;
let dir: string;
let url: URL;
let store: ChatStore;
let approvals: ApprovalBroker;
const events: AgentEvent[] = [];

let tools: XrpTools;
/** What the robot's page shows for agents outside the website. */
let shown: ExternalApproval[] = [];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "mcp-"));
  store = new ChatStore(dir);
  approvals = new ApprovalBroker(store, { isOpen: () => true, showApprovals: (_id, p) => void (shown = p) });
  approvals.onRequest((_c, e) => events.push(e));
  // One connected robot whose session is never reached: the approval comes first.
  const summary = { id: "00000000000a1b2c", shortId: "a1b2c", name: "alice", model: "XRP", transports: {}, best: "usb", connection: { transport: "usb", pinned: false, state: "connected" }, running: false, lastSeen: 1 };
  const manager = { summaries: () => [summary], session: () => ({ running: false }) as never, onSession: () => () => undefined };
  const workspaces = { path: async () => "/tmp", syncDir: async () => "/tmp", info: async () => ({ path: "/tmp", syncRoot: "." }), workspace: async () => ({}) as never };
  const consoleLog = { mark: () => 0, since: () => "", tail: () => "" };
  const docs = { index: async () => "", search: async () => [], read: async () => "" };
  tools = new XrpTools(manager, workspaces, consoleLog as never, docs as never, approvals, store);

  const handler = createMcpHandler(tools, "GUIDE", "0.0.0");
  app = Fastify();
  app.post("/mcp", async (req, reply) => {
    reply.hijack();
    await handler(req.raw, reply.raw, req.body);
  });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const port = (app.server.address() as { port: number }).port;
  url = new URL(`http://127.0.0.1:${port}/mcp`);
});

afterEach(async () => {
  events.length = 0;
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

async function connect(query = ""): Promise<Client> {
  const client = new Client({ name: "test", version: "0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url.toString() + query)));
  return client;
}

describe("MCP endpoint", () => {
  it("lists every tool, read tools flagged readOnly", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    expect(byName.list_robots.annotations?.readOnlyHint).toBe(true);
    expect(byName.run_program.annotations?.readOnlyHint).toBe(false);
    expect(byName.docs_search.annotations?.openWorldHint).toBe(true);
    await client.close();
  });

  it("calls a read tool", async () => {
    const client = await connect();
    const r = await client.callTool({ name: "list_robots", arguments: {} });
    expect(r.isError).toBeFalsy();
    await client.close();
  });

  it("returns a ToolError as isError", async () => {
    const client = await connect();
    const r = await client.callTool({ name: "robot_status", arguments: {} });
    expect(r.isError).toBe(true);
    await client.close();
  });

  it("returns a picture as image content (#189)", async () => {
    tools.find("page_screenshot")!.handler = async () => new ImageResult("AAAA", "image/png");
    const client = await connect();
    const r = await client.callTool({ name: "page_screenshot", arguments: {} });
    expect(r.content).toEqual([{ type: "image", data: "AAAA", mimeType: "image/png" }]);
    await client.close();
  });

  it("an act tool called with ?chat= asks the user first", async () => {
    const chat = await store.create("00000000000a1b2c", "claude");
    const client = await connect(`?chat=${chat.id}`);
    const pending = client.callTool({ name: "run_program", arguments: { path: "/main.py" } });
    await vi.waitFor(() => expect(events.some((e) => e.type === "approval_request")).toBe(true));
    const req = events.find((e) => e.type === "approval_request") as Extract<AgentEvent, { type: "approval_request" }>;
    expect(req.kind).toBe("robot");
    await approvals.resolve(req.requestId, "decline");
    const r = await pending;
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r.content)).toContain("declined");
    await client.close();
  });

  it("an act tool called without a chat asks on the robot's page (#180)", async () => {
    const client = await connect();
    expect(client.getInstructions()).toBe("GUIDE");
    const pending = client.callTool({ name: "run_program", arguments: { path: "/main.py" } });
    await vi.waitFor(() => expect(shown).toHaveLength(1));
    expect(shown[0].summary).toContain("/main.py");
    await approvals.resolve(shown[0].requestId, "decline");
    expect(JSON.stringify((await pending).content)).toContain("declined");
    await client.close();
  });

  it("withdraws the question when the client goes away (#180)", async () => {
    const client = await connect();
    client.callTool({ name: "run_program", arguments: { path: "/main.py" } }).catch(() => undefined);
    await vi.waitFor(() => expect(shown).toHaveLength(1));
    await client.close();
    await vi.waitFor(() => expect(shown).toEqual([]));
  });

  it("names the calling agent", () => {
    expect(agentName("claude-code/2.1.0 (cli)")).toBe("Claude Code");
    expect(agentName("codex_cli_rs/0.150.0")).toBe("Codex");
    expect(agentName(undefined)).toBe("An AI agent");
  });
});
