// The Anthropic API key, encrypted with the operating system's keychain.
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { HttpError } from "../errors.js";
import { writeFileAtomic } from "../json-file.js";
import { dataDir } from "../paths.js";

const keyFile = () => join(dataDir(), "agent", "anthropic-key.bin");

/** Electron's `safeStorage`, loaded lazily so plain Node (tests, tooling) never needs Electron. */
async function safeStorage() {
  return (await import("electron")).safeStorage;
}

/** The stored key, or `null` when none is stored (or it cannot be decrypted). */
export async function getApiKey(): Promise<string | null> {
  let bytes: Buffer;
  try {
    bytes = await readFile(keyFile());
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
  try {
    return (await safeStorage()).decryptString(bytes);
  } catch {
    return null;
  }
}

/** Encrypts and stores the key. Throws `412 secure_storage_unavailable` without OS encryption. */
export async function setApiKey(key: string): Promise<void> {
  const storage = await safeStorage();
  if (!storage.isEncryptionAvailable()) {
    throw new HttpError(412, "secure_storage_unavailable", "This computer cannot store the key securely");
  }
  await writeFileAtomic(keyFile(), storage.encryptString(key));
}

export async function deleteApiKey(): Promise<void> {
  await rm(keyFile(), { force: true });
}

/** `sk-ant-…1234`: all the UI ever learns about the key. */
export function maskKey(key: string): string {
  return `sk-ant-…${key.slice(-4)}`;
}

/** Asks Anthropic whether the key works (`GET /v1/models`). Network errors count as invalid. */
export async function validateApiKey(key: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  try {
    const res = await fetchImpl("https://api.anthropic.com/v1/models", {
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
      signal: AbortSignal.timeout(10_000),
    });
    return res.status === 200;
  } catch {
    return false;
  }
}
