import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ChatStore, DEFAULT_TITLE } from "../../../app/src/agent/chats";

let dir: string;
let store: ChatStore;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "chats-"));
  store = new ChatStore(dir);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("ChatStore", () => {
  it("creates chats with a default title and lists them newest first", async () => {
    const a = await store.create("r1", "codex");
    await new Promise((r) => setTimeout(r, 5));
    const b = await store.create("r1", "claude");
    await store.create("r2", "codex");
    expect(a.title).toBe(DEFAULT_TITLE);
    expect((await store.list("r1")).map((c) => c.id)).toEqual([b.id, a.id]);
  });

  it("round-trips history without deltas and titles the chat after the first message", async () => {
    const c = await store.create("r1", "codex");
    await store.append(c.id, { type: "user", text: "Hello robot, drive forward please" });
    await store.append(c.id, { type: "delta", text: "He" });
    await store.append(c.id, { type: "assistant", text: "Hello" });
    expect((await store.history(c.id)).map((e) => e.type)).toEqual(["user", "assistant"]);
    expect((await store.get(c.id)).title).toBe("Hello robot, drive forward please");
  });

  it("updates the policy and deletes", async () => {
    const c = await store.create("r1", "codex");
    expect((await store.update(c.id, { policy: "allow_robot_actions" })).policy).toBe("allow_robot_actions");
    await store.delete(c.id);
    await expect(store.get(c.id)).rejects.toMatchObject({ status: 404, code: "unknown_chat" });
  });
});
