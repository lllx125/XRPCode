import { describe, expect, it, vi } from "vitest";
import { ExternalAgents } from "../../../app/src/agent/external";
import { MCP_URL } from "../../../app/src/agent/mcp-server";

const ok = (output = "") => ({ code: 0, output });
const bad = (output = "") => ({ code: 1, output });

/** An installed fake CLI; `answer` decides what each command returns. */
function setup(answer: (command: string) => { code: number; output: string } = () => ok(), path: string | null = "/bin/cli") {
  const commands: string[] = [];
  const run = vi.fn(async (_path: string, args: string[]) => {
    commands.push(args.join(" "));
    return answer(args.join(" "));
  });
  return { agents: new ExternalAgents({ find: async () => path, run }), commands };
}

describe("ExternalAgents (#180)", () => {
  it("adds the server with each agent's own command, replacing an old entry", async () => {
    const { agents, commands } = setup();
    await agents.add("claude");
    await agents.add("codex");
    await agents.add("antigravity");
    expect(commands).toEqual([
      "mcp remove --scope user xrpcode",
      `mcp add --transport http --scope user xrpcode ${MCP_URL}`,
      "mcp remove xrpcode",
      `mcp add xrpcode --url ${MCP_URL}`,
      "mcp remove xrpcode",
      `mcp add xrpcode ${MCP_URL}`,
    ]);
  });

  it("is registered only with the current address", async () => {
    expect(await setup(() => ok(`URL: ${MCP_URL}`)).agents.registered("claude")).toBe(true);
    expect(await setup(() => ok("URL: http://127.0.0.1:47823/mcp")).agents.registered("claude")).toBe(false);
    expect(await setup(() => bad("No MCP server")).agents.registered("codex")).toBe(false);
    expect(await setup(() => ok("xrpcode  enabled")).agents.registered("antigravity")).toBe(true);
    expect(await setup(() => ok(MCP_URL), null).agents.registered("codex")).toBe(false);
  });

  it("reports failures, but not the removal of a missing entry", async () => {
    await expect(setup(() => bad("config is broken")).agents.add("codex")).rejects.toMatchObject({ code: "external_failed", message: "config is broken" });
    await expect(setup(() => bad("not found")).agents.remove("claude")).resolves.toBeUndefined();
    await expect(setup((c) => (c.includes("get") ? ok(MCP_URL) : bad("locked"))).agents.remove("claude")).rejects.toThrow("locked");
    await expect(setup(() => ok(), null).agents.add("claude")).rejects.toMatchObject({ code: "not_installed" });
  });
});
