import { describe, expect, it } from "vitest";
import { deleteDraft, isDraftStale, listDrafts, loadDraft, saveDraft } from "@/coding/drafts";

describe("drafts", () => {
  it("saves, loads, lists and deletes", async () => {
    await saveDraft("r", "/a.py", "new", "old");
    const d = await loadDraft("r", "/a.py");
    expect(d?.text).toBe("new");
    expect((await listDrafts("r")).map((x) => x.path)).toEqual(["/a.py"]);
    expect(await listDrafts("other")).toEqual([]);
    await deleteDraft("r", "/a.py");
    expect(await loadDraft("r", "/a.py")).toBeNull();
  });

  it("detects a stale draft", () => {
    const d = { text: "n", baseText: "old", savedAt: 0 };
    expect(isDraftStale(d, "old")).toBe(false);
    expect(isDraftStale(d, "changed")).toBe(true);
  });
});
