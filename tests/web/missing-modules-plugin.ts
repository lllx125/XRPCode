// Test-only Vite plugin: resolves `@/...` imports whose file does not exist (yet) to an
// empty virtual module. Site's tests mock every module that belongs to another module
// with `vi.mock(...)`, and Vitest can only mock an import that resolves to something.
// When the real file exists the plugin steps aside, so nothing changes once all modules land.
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

const EXTENSIONS = ["", ".ts", ".tsx", ".js", ".mjs", ".json", "/index.ts", "/index.tsx"];

export function missingModules(webSrc: string, coreEntry?: string): Plugin {
  return {
    name: "xrpcode-test-missing-modules",
    enforce: "pre",
    resolveId(source) {
      // `@xrpcode/core` resolves to core/src/index.ts, which is Connection's file.
      if (source === "@xrpcode/core") return coreEntry && !existsSync(coreEntry) ? "\0missing:" + source : null;
      // Vite's alias plugin may already have rewritten `@/x` to `<webSrc>/x`.
      const base = source.startsWith("@/") ? path.join(webSrc, source.slice(2)) : source;
      if (!base.startsWith(webSrc + path.sep)) return null;
      if (EXTENSIONS.some((ext) => existsSync(base + ext) && !base.endsWith("/") && (ext !== "" || !isDir(base + ext)))) {
        return null;
      }
      return "\0missing:" + source;
    },
    load(id) {
      return id.startsWith("\0missing:") ? "export default {};" : null;
    },
  };
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}
