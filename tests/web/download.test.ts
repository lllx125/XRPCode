// Download links and release packaging (specs/app-shell.md -> "Download links", "Packaging").
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const root = (p: string) => resolve(__dirname, "../..", p);
const vercelPath = root("web/vercel.json");

describe("download redirects", () => {
  // web/vercel.json is owned by Site; skip until it exists.
  it.skipIf(!existsSync(vercelPath))("redirects windows and macos to the fixed-name release assets", () => {
    const { redirects } = JSON.parse(readFileSync(vercelPath, "utf8")) as { redirects: { source: string; destination: string; permanent?: boolean }[] };
    const find = (s: string) => redirects.find((r) => r.source === s);
    expect(find("/download/windows")).toMatchObject({
      destination: "https://github.com/lllx125/XRPCode/releases/latest/download/xrpVibe-Setup.exe",
      permanent: false,
    });
    expect(find("/download/macos")).toMatchObject({
      destination: "https://github.com/lllx125/XRPCode/releases/latest/download/xrpVibe.dmg",
      permanent: false,
    });
    expect(find("/download/linux")).toBeUndefined();
  });
});

describe("release packaging", () => {
  it("app-release.yml uploads both versioned and fixed-name assets", () => {
    const wf = parse(readFileSync(root(".github/workflows/app-release.yml"), "utf8"));
    expect(wf.on.push.tags).toEqual(["app-v*"]);
    const include = wf.jobs.build.strategy.matrix.include as { os: string; installer: string; fixed: string }[];
    expect(include.map((i) => i.fixed).sort()).toEqual(["xrpVibe-Setup.exe", "xrpVibe.dmg"]);
    // Versioned installers use the builder's artifactName patterns.
    expect(include.find((i) => i.os === "windows-latest")!.installer).toContain("xrpVibe-Setup-");
    expect(include.find((i) => i.os === "macos-latest")!.installer).toContain(".dmg");
    const upload = JSON.stringify(wf.jobs.build.steps);
    expect(upload).toContain("gh release upload");
    expect(upload).toContain("matrix.fixed");
  });

  it("electron-builder.yml registers the xrpcode scheme and installs per user on Windows", () => {
    const cfg = parse(readFileSync(root("app/electron-builder.yml"), "utf8"));
    expect(cfg.protocols).toEqual([{ name: "xrpVibe", schemes: ["xrpcode"] }]);
    expect(cfg.nsis).toMatchObject({ oneClick: true, perMachine: false });
    expect(cfg.mac.extendInfo.LSUIElement).toBe(true);
  });
});
