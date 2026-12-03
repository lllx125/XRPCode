import { describe, expect, it } from "vitest";
import { Integrations, MCP_URL, type Runner } from "../../../app/src/agent/integrations";

/** Integrations with both CLIs "installed" and a runner that records calls. */
function setup(listOutput = "", code = 0) {
  const calls: { path: string; args: readonly string[] }[] = [];
  const run: Runner = async (path, args) => {
    calls.push({ path, args });
    return { code, output: args[1] === "list" ? listOutput : "" };
  };
  const integrations = new Integrations({ codexPath: () => null, find: async (n) => `/bin/${n}`, run });
  return { calls, integrations };
}

describe("Integrations", () => {
  it("runs the exact register / unregister commands", async () => {
    const { calls, integrations } = setup();
    await integrations.register("codex");
    await integrations.unregister("codex");
    await integrations.register("claude");
    await integrations.unregister("claude");
    expect(calls.map((c) => [c.path, ...c.args])).toEqual([
      ["/bin/codex", "mcp", "add", "xrpcode", "--url", MCP_URL],
      ["/bin/codex", "mcp", "remove", "xrpcode"],
      ["/bin/claude", "mcp", "add", "--transport", "http", "--scope", "user", "xrpcode", MCP_URL],
      ["/bin/claude", "mcp", "remove", "--scope", "user", "xrpcode"],
    ]);
  });

  it("parses `mcp list` output", async () => {
    expect((await setup(`xrpcode  ${MCP_URL}`).integrations.status()).codex).toEqual({ installed: true, registered: true });
    expect((await setup("other  http://x").integrations.status()).claude).toEqual({ installed: true, registered: false });
  });

  it("reports a missing CLI and failing commands", async () => {
    const none = new Integrations({ codexPath: () => null, find: async () => null });
    expect((await none.status()).codex).toEqual({ installed: false, registered: false });
    await expect(none.register("codex")).rejects.toMatchObject({ code: "cli_not_installed" });
    await expect(setup("", 1).integrations.register("claude")).rejects.toMatchObject({ code: "cli_failed" });
  });

  it("shows the commands as text", () => {
    expect(setup().integrations.commands().claude).toBe(`claude mcp add --transport http --scope user xrpcode ${MCP_URL}`);
  });
});
