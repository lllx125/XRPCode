// Subpage list, reserved paths and URL helpers (specs/site.md -> web/src/site/routes.ts).

export type SubpageId = "code" | "control" | "twin" | "agent" | "connection";

export interface Subpage {
  id: SubpageId;
  /** English label (the top bar translates it with the `xrpcode.nav.<id>` key). */
  label: string;
  /** lucide-react icon name. */
  icon: string;
  /** True when the subpage only works with the local app (shown with a lock in browser mode). */
  needsApp: boolean;
}

/** Subpages in top-bar order. */
export const SUBPAGES: Subpage[] = [
  { id: "code", label: "Code", icon: "Code", needsApp: false },
  { id: "control", label: "Control", icon: "Gamepad2", needsApp: false },
  { id: "twin", label: "Robot", icon: "Bot", needsApp: false },
  { id: "agent", label: "Agent", icon: "Sparkles", needsApp: true },
  { id: "connection", label: "Connection", icon: "Cable", needsApp: false },
];

export const DEFAULT_SUBPAGE: SubpageId = "code";

/** A phone: portrait (narrow) or landscape (touch screen with little height). */
export const PHONE_QUERY = "(max-width: 639px), (pointer: coarse) and (max-height: 500px)";

/** True on a phone (see `PHONE_QUERY`); false where `matchMedia` is unavailable. */
export function isPhone(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.(PHONE_QUERY).matches;
}

/** Subpage a robot opens on: Control on a phone (phones drive, they don't code), else Code. */
export function defaultSubpage(): SubpageId {
  return isPhone() ? "control" : DEFAULT_SUBPAGE;
}

/**
 * First URL segments that belong to the site, not to a robot. A robot whose bare name
 * equals one of these is still reachable by its full slug (`name-shortid`).
 */
export const RESERVED_PATHS = [
  "docs",
  "download",
  "robot-page",
  "xrpweb",
  "firmware-loader",
  "assets",
  "llms.mdx",
  "llms.txt",
  "llms-full.txt",
  "docs-index.json",
  "api",
];

/** URL of one subpage of one robot, e.g. `/alice-0c85e/code`. */
export function subpageHref(slug: string, id: SubpageId): string {
  return "/" + slug + "/" + id;
}
