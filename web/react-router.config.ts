import type { Config } from "@react-router/dev/config";
import { docsPrerenderPaths } from "./src/docs/prerender";

// SPA mode: every route renders in the browser; only "/" and the docs files are
// prerendered. The build also writes build/client/__spa-fallback.html.
export default {
  appDirectory: "src/app",
  ssr: false,
  prerender: async () => ["/", ...(await docsPrerenderPaths())],
} satisfies Config;
