import { beforeEach, describe, expect, it, vi } from "vitest";
import { modelStore, sha256Hex } from "@/twin/model-store";

beforeEach(() => {
  let n = 0;
  URL.createObjectURL = vi.fn(() => "blob:test-" + n++);
  URL.revokeObjectURL = vi.fn();
});

describe("modelStore", () => {
  it("puts, gets and deletes a model", async () => {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const sha = await sha256Hex(bytes);
    await modelStore.putModel("r1", sha, bytes);
    const got = await modelStore.getModel("r1");
    expect(got?.sha256).toBe(sha);
    expect([...got!.bytes]).toEqual([1, 2, 3, 4]);
    await modelStore.deleteModel("r1");
    expect(await modelStore.getModel("r1")).toBeNull();
  });

  it("refuses a wrong checksum and a model over 20 MB", async () => {
    await expect(modelStore.putModel("r2", "00", new Uint8Array([1]))).rejects.toThrow(/checksum/);
    const big = new Uint8Array(20 * 1024 * 1024 + 1);
    await expect(modelStore.putModel("r2", await sha256Hex(big), big)).rejects.toThrow(/Simplify/);
  });

  it("stores thumbnails, lists one URL each and revokes a replaced URL", async () => {
    await modelStore.putThumbnail("t1", new Blob(["a"], { type: "image/webp" }));
    await modelStore.putThumbnail("t2", new Blob(["b"], { type: "image/webp" }));
    const first = await modelStore.listThumbnails();
    expect(Object.keys(first).sort()).toEqual(["t1", "t2"]);
    await modelStore.putThumbnail("t1", new Blob(["c"], { type: "image/webp" }));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(first.t1);
    const second = await modelStore.listThumbnails();
    expect(second.t1).not.toBe(first.t1);
    expect(await modelStore.getThumbnail("t1")).not.toBeNull();
  });

  it("refuses a thumbnail over 200 KB", async () => {
    await expect(modelStore.putThumbnail("t3", new Blob([new Uint8Array(200 * 1024 + 1)]))).rejects.toThrow();
  });

  it("sha256Hex falls back to pure-JS SHA-256 when crypto.subtle is missing (#154)", async () => {
    const enc = new TextEncoder();
    const orig = globalThis.crypto;
    // Empty, "abc", multi-block (>55 bytes), and non-zero byteOffset view.
    const samples = [
      enc.encode(""),
      enc.encode("abc"),
      enc.encode("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
      new Uint8Array([0, 1, 2, 3, 4, 5]).subarray(2, 5),
    ];
    const expected = await Promise.all(samples.map((s) => sha256Hex(s)));
    expect(expected[0]).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(expected[1]).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");

    vi.stubGlobal("crypto", {});
    try {
      for (let i = 0; i < samples.length; i++) {
        expect(await sha256Hex(samples[i])).toBe(expected[i]);
      }
      await modelStore.putModel("r-http", expected[2], samples[2]);
      expect((await modelStore.getModel("r-http"))?.sha256).toBe(expected[2]);
    } finally {
      vi.stubGlobal("crypto", orig);
    }
  });
});
