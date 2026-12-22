import { index, layout, route } from "@react-router/dev/routes";
import type { RouteConfig } from "@react-router/dev/routes";

// Route table. Doc's routes come first and sit outside the robot providers, so
// reading the docs never probes the local app (except for the Agent sidebar in a
// browser that has already used the app, see docs-agent.tsx).
export default [
  route("docs/*", "routes/docs.tsx"),
  route("llms.txt", "routes/llms.txt.ts"),
  route("llms-full.txt", "routes/llms-full.txt.ts"),
  route("llms.mdx/*", "routes/llms.mdx.ts"),
  route("docs-index.json", "routes/docs-index.json.ts"),
  route("api/search", "routes/search.ts"),

  // Robot providers stay mounted across `/` and every robot subpage.
  layout("routes/app-providers.tsx", [
    index("routes/home.tsx"),
    route("download", "routes/download.tsx"),
    route("robot/:slug", "routes/robot.tsx", [
      index("routes/robot-index.tsx"),
      route("code", "routes/code.tsx"),
      route("control", "routes/control.tsx"),
      route("twin", "routes/twin.tsx"),
      route("agent", "routes/agent.tsx"),
      route("connection", "routes/connection.tsx"),
      route("*", "routes/not-found.tsx", { id: "robot-not-found" }),
    ]),
    // Old robot links `/<slug>[/<tab>]` (before #67) redirect to `/robot/...`.
    route(":slug/*", "routes/legacy-robot.tsx"),
  ]),
  route("*", "routes/not-found.tsx"),
] satisfies RouteConfig;
