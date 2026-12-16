import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { BACKUP_META, backupFileName, backupToZip, planRestore, restoreFromZip } from "@/coding/backup";
import { MemorySource } from "./memory-source";

describe("backup", () => {
  it("names the archive after the robot", () => {
    expect(backupFileName("xrp-1", new Date(2026, 0, 2, 3, 4, 5))).toMatch(/^xrp-1.*\.zip$/);
  });

  it("round-trips files and reports overwrites", async () => {
    const a = new MemorySource({ "/prog.py": "m", "/lib/x.py": "x" });
    const blob = await backupToZip(a, "xrp-1");
    const zip = await JSZip.loadAsync(blob);
    expect(Object.keys(zip.files)).toContain(BACKUP_META);

    const b = new MemorySource({ "/prog.py": "other" });
    const { plan } = await planRestore(b, blob);
    expect(plan.overwrites).toContain("/prog.py");
    await restoreFromZip(b, blob);
    expect(b.text("/prog.py")).toBe("m");
    expect(b.text("/lib/x.py")).toBe("x");
  });
});
