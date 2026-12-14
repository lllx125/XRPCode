// crossOriginWorker (specs/coding-panel.md -> "xrpweb-url.ts", issue #87), with `Worker`,
// `URL.createObjectURL` and `URL.revokeObjectURL` mocked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { crossOriginWorker } from "@/coding/monaco/cross-origin-worker";

const workerCtor = vi.fn();
let blobs: Blob[];

beforeEach(() => {
  blobs = [];
  workerCtor.mockReset();
  vi.stubGlobal("Worker", function (this: unknown, url: unknown, opts: unknown) {
    workerCtor(url, opts);
  });
  URL.createObjectURL = vi.fn((b: Blob) => (blobs.push(b), "blob:mock-1")) as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

describe("crossOriginWorker", () => {
  it("creates a same-origin worker directly from the URL", () => {
    const url = new URL("/assets/w.js", window.location.origin);
    crossOriginWorker(url, { type: "module" });
    expect(workerCtor).toHaveBeenCalledTimes(1);
    expect(String(workerCtor.mock.calls[0][0])).toBe(url.href);
    expect(workerCtor.mock.calls[0][1]).toEqual({ type: "module" });
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it("wraps a cross-origin module worker in a blob that imports it, then revokes the blob URL", async () => {
    crossOriginWorker("https://site.example/assets/w.js", { type: "module" });
    expect(workerCtor).toHaveBeenCalledWith("blob:mock-1", { type: "module" });
    expect(await blobs[0].text()).toBe('import "https://site.example/assets/w.js";');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock-1");
  });

  it("uses importScripts for a classic cross-origin worker", async () => {
    crossOriginWorker(new URL("https://site.example/w.js"));
    expect(workerCtor).toHaveBeenCalledWith("blob:mock-1", undefined);
    expect(await blobs[0].text()).toBe('importScripts("https://site.example/w.js");');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock-1");
  });
});
