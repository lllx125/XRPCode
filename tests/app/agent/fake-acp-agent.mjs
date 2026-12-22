// A fake `agy acp`: ACP (JSON-RPC over stdio), scripted by the text of the prompt's last block.
// Every message received is appended to the file named by FAKE_LOG (one JSON per line).
// FAKE_NO_HTTP=1 hides the http MCP capability.
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const log = (m) => appendFileSync(process.env.FAKE_LOG, JSON.stringify(m) + "\n");
const send = (m) => process.stdout.write(JSON.stringify(m) + "\n");
const update = (sessionId, u) => send({ method: "session/update", params: { sessionId, update: u } });
const chunk = (sessionId, text) => update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
let S = "sess-1";
let nextServerId = 100;
const waiting = new Map(); // server request id -> continuation
let cancelWaiter = null;

function ask(params, then) {
  const id = nextServerId++;
  waiting.set(id, then);
  send({ id, method: "session/request_permission", params });
}
const OPTIONS = [
  { optionId: "allow-1", name: "Allow", kind: "allow_once" },
  { optionId: "allow-all", name: "Always", kind: "allow_always" },
  { optionId: "no-1", name: "Reject", kind: "reject_once" },
];

function prompt(id, params) {
  S = params.sessionId;
  const blocks = params.prompt;
  const text = blocks[blocks.length - 1].text;
  const end = (stopReason = "end_turn") => send({ id, result: { stopReason } });
  if (text === "plain") {
    chunk(S, "Hel");
    chunk(S, "lo");
    end();
  } else if (text === "tool") {
    update(S, { sessionUpdate: "tool_call", toolCallId: "t1", title: "Read file", kind: "read", status: "in_progress", rawInput: { path: "a.py" } });
    update(S, { sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed", content: [{ type: "content", content: { type: "text", text: "print(1)" } }] });
    end();
  } else if (text === "edit") {
    update(S, { sessionUpdate: "tool_call", toolCallId: "e1", title: "Edit main.py", kind: "edit", status: "completed", content: [{ type: "diff", path: "/w/main.py", oldText: "a", newText: "b" }] });
    end();
  } else if (text === "thought") {
    update(S, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "thinking" } });
    update(S, { sessionUpdate: "plan", entries: [] });
    chunk(S, "ok");
    end();
  } else if (text === "text-tool") {
    chunk(S, "Let me look.");
    update(S, { sessionUpdate: "tool_call", toolCallId: "t1", title: "Read file", kind: "read", status: "completed" });
    chunk(S, "Found it.");
    end();
  } else if (text === "cmd") {
    update(S, { sessionUpdate: "tool_call", toolCallId: "c1", title: "ls", kind: "execute", status: "pending", rawInput: { command: "ls" } });
    ask({ sessionId: S, toolCall: { toolCallId: "c1", title: "ls", kind: "execute" }, options: OPTIONS }, () => {
      update(S, { sessionUpdate: "tool_call_update", toolCallId: "c1", status: "completed", content: [{ type: "content", content: { type: "text", text: "a.py" } }] });
      end();
    });
  } else if (text === "mcp") {
    ask({ sessionId: S, toolCall: { toolCallId: "m1", title: "xrpcode: list_robots", kind: "other" }, options: OPTIONS }, () => {
      chunk(S, "done");
      end();
    });
  } else if (text === "wait") {
    chunk(S, "start");
    cancelWaiter = () => end("cancelled");
  } else if (text === "waitperm") {
    ask({ sessionId: S, toolCall: { toolCallId: "c2", title: "rm x", kind: "execute" }, options: OPTIONS }, (r) => log({ permissionAnswer: r }));
    cancelWaiter = () => end("cancelled");
  } else if (text === "refuse") {
    end("refusal");
  } else if (text === "fail") {
    send({ id, error: { code: -32000, message: "boom" } });
  } else {
    end();
  }
}

createInterface({ input: process.stdin }).on("line", (line) => {
  const msg = JSON.parse(line);
  log(msg);
  if (msg.method === "initialize") {
    send({
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentCapabilities: { loadSession: true, promptCapabilities: { image: true }, mcpCapabilities: { http: process.env.FAKE_NO_HTTP !== "1" } },
      },
    });
  } else if (msg.method === "session/new") {
    send({ id: msg.id, result: { sessionId: S, models: { currentModelId: "fast", availableModels: [{ modelId: "fast", name: "Fast" }, { modelId: "pro", name: "Pro" }] } } });
  } else if (msg.method === "session/load") {
    if (msg.params.sessionId === "gone") send({ id: msg.id, error: { code: -32002, message: "Session not found" } });
    else {
      chunk(msg.params.sessionId, "replayed history"); // must be ignored by the client
      send({ id: msg.id, result: null });
    }
  } else if (msg.method === "session/prompt") {
    prompt(msg.id, msg.params);
  } else if (msg.method === "session/set_model") {
    send({ id: msg.id, result: {} });
  } else if (msg.method === "session/cancel") {
    cancelWaiter?.();
    cancelWaiter = null;
  } else if (msg.id !== undefined && msg.method === undefined) {
    const then = waiting.get(msg.id);
    waiting.delete(msg.id);
    then?.(msg.result);
  } else if (msg.id !== undefined) {
    send({ id: msg.id, error: { code: -32601, message: "unknown" } });
  }
});
