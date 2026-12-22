// Checks the protocol names CodexProvider relies on against the schema the installed
// `codex` generates. Skipped when `codex` is not installed.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

function hasCodex(): boolean {
  try {
    execFileSync("codex", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

describe.skipIf(!hasCodex())("codex app-server schema", () => {
  let dir: string;
  /** The text of a generated schema file (a substring search is enough for names). */
  const text = (file: string) => readFileSync(join(dir, file), "utf8");
  /** Property names anywhere in a schema file. */
  const props = (file: string): Set<string> => {
    const names = new Set<string>();
    const walk = (o: unknown) => {
      if (Array.isArray(o)) o.forEach(walk);
      else if (o && typeof o === "object") {
        const rec = o as Record<string, unknown>;
        if (rec.properties && typeof rec.properties === "object") Object.keys(rec.properties).forEach((k) => names.add(k));
        Object.values(rec).forEach(walk);
      }
    };
    walk(JSON.parse(text(file)));
    return names;
  };

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "codex-schema-"));
    execFileSync("codex", ["app-server", "generate-json-schema", "--out", dir], { stdio: "ignore" });
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("knows the client request methods", () => {
    const requests = text("ClientRequest.json");
    for (const m of ["initialize", "account/read", "account/login/start", "thread/start", "thread/resume", "turn/start", "turn/interrupt", "model/list"]) {
      expect(requests, m).toContain(`"${m}"`);
    }
  });

  it("knows the notifications and server requests", () => {
    const notes = text("ServerNotification.json");
    for (const m of ["item/agentMessage/delta", "item/started", "item/completed", "item/reasoning/summaryTextDelta", "item/reasoning/summaryPartAdded", "turn/completed", "error", "account/login/completed"]) {
      expect(notes, m).toContain(`"${m}"`);
    }
    const reqs = text("ServerRequest.json");
    for (const m of ["item/commandExecution/requestApproval", "item/fileChange/requestApproval", "mcpServer/elicitation/request"]) {
      expect(reqs, m).toContain(`"${m}"`);
    }
  });

  it("has the request fields in use", () => {
    expect([...props("v2/ThreadStartParams.json")]).toEqual(
      expect.arrayContaining(["cwd", "approvalPolicy", "sandbox", "developerInstructions", "config"]),
    );
    expect([...props("v2/ThreadResumeParams.json")]).toEqual(expect.arrayContaining(["threadId", "cwd", "developerInstructions", "config"]));
    expect([...props("v2/TurnStartParams.json")]).toEqual(expect.arrayContaining(["threadId", "input", "model", "summary"]));
    expect([...props("v2/TurnInterruptParams.json")]).toEqual(expect.arrayContaining(["threadId", "turnId"]));
    expect([...props("v2/LoginAccountParams.json")]).toEqual(expect.arrayContaining(["type", "apiKey"]));
    expect([...props("v2/GetAccountParams.json")]).toContain("refreshToken");
  });

  it("has the notification and response fields in use", () => {
    expect([...props("v2/AgentMessageDeltaNotification.json")]).toContain("delta");
    expect(text("v2/TurnStartParams.json")).toContain('"localImage"');
    for (const f of ["model", "displayName", "hidden", "isDefault"]) expect(text("v2/ModelListResponse.json"), f).toContain(`"${f}"`);
    expect([...props("v2/TurnCompletedNotification.json")]).toEqual(expect.arrayContaining(["threadId", "turn"]));
    expect([...props("CommandExecutionRequestApprovalParams.json")]).toEqual(expect.arrayContaining(["command", "cwd", "reason", "threadId"]));
    expect(text("CommandExecutionRequestApprovalResponse.json")).toContain("acceptForSession");
    expect(readdirSync(dir).length).toBeGreaterThan(10);
  });
});
