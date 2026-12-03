// Entry point of the app's Connection module, imported lazily by the App shell (server.ts).
export { KnownRobotStore, type KnownRobot } from "./store.js";
export { Discovery, type BleSeen, type DiscoverySnapshot, type UsbSeen, type WifiSeen } from "./discovery.js";
export { ConnectionManager, ManagedSession, type AppEvent } from "./manager.js";
export { connectionRoutes } from "./api.js";
