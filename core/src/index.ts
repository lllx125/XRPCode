/**
 * Entry point of `@xrpcode/core`, the TypeScript shared by the website and
 * the local app: everything under `connection/`, Coding Panel's workspace
 * types and Agent's chat types.
 */

export * from "./connection/types";
export * from "./connection/identity";
export * from "./connection/transport";
export * from "./connection/transports/websocket";
export * from "./connection/robot-http";
export * from "./connection/raw-repl";
export * from "./connection/session";
export * from "./connection/snippets";
export * from "./connection/xpp";
export * from "./connection/console-filter";
export * from "./connection/platform";

export * from "./workspace/types";
export * from "./workspace/git-types";
export * from "./workspace/ignore-match";
export * from "./agent/types";
export * from "./twin/twin-file";
export * from "./twin/twin-changes";
