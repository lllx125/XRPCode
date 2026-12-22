// A fake `codex app-server`: JSON-RPC over stdio, scripted by the text of the turn.
// Every message received is appended to the file named by FAKE_LOG (one JSON per line).
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const log = (m) => appendFileSync(process.env.FAKE_LOG, JSON.stringify(m) + "\n");
const send = (m) => process.stdout.write(JSON.stringify(m) + "\n");
const note = (method, params) => send({ method, params });
const T = "thread-1";
let turnSeq = 0;
let nextServerId = 100;
/** Server requests waiting for the client's answer: id -> continuation. */
const waiting = new Map();

function ask(method, params, then) {
  const id = nextServerId++;
  waiting.set(id, then);
  send({ id, method, params });
}

function finish(turnId, status = "completed", error) {
  note("turn/completed", { threadId: T, turn: { id: turnId, status, ...(error ? { error: { message: error } } : {}) } });
}

function runTurn(turnId, text) {
  if (text === "plain") {
    note("item/agentMessage/delta", { delta: "Hel", itemId: "m1", threadId: T, turnId });
    note("item/agentMessage/delta", { delta: "lo", itemId: "m1", threadId: T, turnId });
    note("item/completed", { item: { type: "agentMessage", id: "m1", text: "Hello" }, threadId: T, turnId });
    finish(turnId);
  } else if (text === "cmd") {
    note("item/started", { item: { type: "commandExecution", id: "c1", command: "ls", status: "inProgress" }, threadId: T, turnId });
    ask("item/commandExecution/requestApproval", { itemId: "c1", command: "ls", cwd: "/w", reason: "list", threadId: T, turnId }, () => {
      note("item/completed", { item: { type: "commandExecution", id: "c1", command: "ls", aggregatedOutput: "a.py", exitCode: 0, status: "completed" }, threadId: T, turnId });
      finish(turnId);
    });
  } else if (text === "items") {
    note("item/completed", { item: { type: "fileChange", id: "f1", status: "completed", changes: [{ path: "/w/main.py", diff: "+x", kind: { type: "add" } }] }, threadId: T, turnId });
    note("item/completed", { item: { type: "mcpToolCall", id: "t1", server: "xrpcode", tool: "list_robots", arguments: {}, result: { content: [{ type: "text", text: "[]" }] }, status: "completed" }, threadId: T, turnId });
    finish(turnId);
  } else if (text === "think") {
    note("item/reasoning/summaryTextDelta", { delta: "Look", itemId: "r1", summaryIndex: 0, threadId: T, turnId });
    note("item/reasoning/summaryPartAdded", { itemId: "r1", summaryIndex: 1, threadId: T, turnId });
    note("item/reasoning/summaryTextDelta", { delta: "Then act", itemId: "r1", summaryIndex: 1, threadId: T, turnId });
    note("item/completed", { item: { type: "reasoning", id: "r1", summary: ["Look", "Then act"], content: [] }, threadId: T, turnId });
    finish(turnId);
  } else if (text === "elicit") {
    ask("mcpServer/elicitation/request", { serverName: "xrpcode", threadId: T, turnId }, () => finish(turnId));
  } else if (text === "fail") {
    note("error", { error: { message: "boom" }, threadId: T, turnId, willRetry: false });
  }
  // "slow": nothing; waits for turn/interrupt.
}

createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  log(m);
  if (m.method === undefined && m.id !== undefined) {
    // Response to one of our server requests.
    waiting.get(m.id)?.(m.result);
    waiting.delete(m.id);
    return;
  }
  switch (m.method) {
    case "initialize":
      send({ id: m.id, result: { userAgent: "fake" } });
      break;
    case "account/read":
      send({ id: m.id, result: { account: { type: "chatgpt", email: "a@b.c", planType: "plus" }, requiresOpenaiAuth: true } });
      break;
    case "account/login/start":
      if (m.params.type === "chatgptDeviceCode") {
        send({ id: m.id, result: { type: "chatgptDeviceCode", loginId: "login-1", verificationUrl: "https://example.test/device", userCode: "ABCD-1234" } });
        // With FAKE_LOGIN_COMPLETE=1 the user finishes the sign-in shortly after.
        if (process.env.FAKE_LOGIN_COMPLETE === "1") setTimeout(() => note("account/login/completed", { loginId: "login-1", success: true, error: null }), 30);
      } else {
        send({ id: m.id, result: { type: "apiKey" } });
      }
      break;
    case "model/list":
      send({ id: m.id, result: { data: [
        { model: "gpt-a", displayName: "GPT A", description: "Best", hidden: false, isDefault: true },
        { model: "gpt-old", displayName: "Old", description: "", hidden: true, isDefault: false },
        { model: "gpt-b", displayName: "", description: "", hidden: false, isDefault: false },
      ] } });
      break;
    case "account/login/cancel":
      send({ id: m.id, result: { status: "canceled" } });
      break;
    case "thread/start":
    case "thread/resume":
      if (m.method === "thread/resume" && m.params.threadId === "gone") send({ id: m.id, error: { code: -32600, message: "no rollout" } });
      else send({ id: m.id, result: { thread: { id: T } } });
      break;
    case "turn/start": {
      const turnId = "turn-" + ++turnSeq;
      send({ id: m.id, result: { turn: { id: turnId } } });
      setTimeout(() => runTurn(turnId, m.params.input.find((i) => i.type === "text")?.text), 10);
      break;
    }
    case "turn/interrupt":
      send({ id: m.id, result: {} });
      finish(m.params.turnId, "interrupted");
      break;
    default:
      if (m.id !== undefined) send({ id: m.id, error: { code: -32601, message: "unknown " + m.method } });
  }
});
