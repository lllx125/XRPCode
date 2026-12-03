import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Reversible fake of Electron's safeStorage (marks the bytes so plain text is never stored).
const available = { value: true };
vi.mock("electron", () => ({
  safeStorage: {
    isEncryptionAvailable: () => available.value,
    encryptString: (s: string) => Buffer.from("enc:" + s.split("").reverse().join("")),
    decryptString: (b: Buffer) => b.toString().slice(4).split("").reverse().join(""),
  },
}));

import { setPathsForTests } from "../../../app/src/paths";
import { deleteApiKey, getApiKey, maskKey, setApiKey, validateApiKey } from "../../../app/src/agent/secrets";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "secrets-"));
  setPathsForTests(root);
  available.value = true;
});
afterEach(() => {
  setPathsForTests(null);
  rmSync(root, { recursive: true, force: true });
});

describe("secrets", () => {
  it("sets, gets and deletes the key", async () => {
    expect(await getApiKey()).toBeNull();
    await setApiKey("sk-ant-abcd1234");
    expect(await getApiKey()).toBe("sk-ant-abcd1234");
    await deleteApiKey();
    expect(await getApiKey()).toBeNull();
  });

  it("refuses to store the key when encryption is unavailable", async () => {
    available.value = false;
    await expect(setApiKey("k")).rejects.toMatchObject({ status: 412, code: "secure_storage_unavailable" });
  });

  it("masks the key", () => {
    expect(maskKey("sk-ant-api03-xxxxWXYZ")).toBe("sk-ant-…WXYZ");
  });

  it("validates through the models endpoint", async () => {
    const ok = vi.fn(async () => new Response("{}", { status: 200 }));
    expect(await validateApiKey("k", ok as never)).toBe(true);
    expect(ok.mock.calls[0][1]).toMatchObject({ headers: { "x-api-key": "k", "anthropic-version": "2023-06-01" } });
    expect(await validateApiKey("k", (async () => new Response("", { status: 401 })) as never)).toBe(false);
    expect(await validateApiKey("k", (async () => { throw new Error("offline"); }) as never)).toBe(false);
  });
});
