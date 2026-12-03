// Tests for web/src/docs/stale.ts (specs/doc.md -> Tests -> stale.test.ts).
import { describe, expect, it, vi } from "vitest";
import { reloadForMissingPage } from "@/docs/stale";

/** Minimal in-memory Storage. */
function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    map,
  };
}

describe("reloadForMissingPage", () => {
  it("reloads once per path, then gives up", () => {
    const storage = memoryStorage();
    const reload = vi.fn();
    expect(reloadForMissingPage("a.md", storage, reload)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(storage.map.has("xrpcode-docs-reload:a.md")).toBe(true);

    expect(reloadForMissingPage("a.md", storage, reload)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(storage.map.has("xrpcode-docs-reload:a.md")).toBe(false);

    expect(reloadForMissingPage("b.md", storage, reload)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("never reloads when storage throws", () => {
    const reload = vi.fn();
    const broken = {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => {},
      removeItem: () => {},
    };
    expect(reloadForMissingPage("a.md", broken, reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
