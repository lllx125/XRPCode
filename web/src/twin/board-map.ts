// Types and loader for the board connector map (`/models/xrp/board-map.json`), generated
// by web/scripts/build-twin-assets.mjs. See specs/digital-twin.md -> board-map.ts.
import type { BoardId } from "@/robot-setup/board";
import { boardIdFor } from "@/robot-setup/board";
import { siteAssetUrl } from "@/site/asset-url";
import type { RobotInfo } from "@xrpcode/core";

export type ConnectorKind =
  | "motor" | "servo" | "rangefinder" | "line" | "qwiic" | "io" | "power" | "button" | "led";

export interface Connector {
  id: string;
  ref: string;
  label: string;
  kind: ConnectorKind;
  motorIndex?: number;
  servoIndex?: number;
  pins: string[];
  /** Single header pin only: the pad number ("1"…"20"). */
  pin?: string;
  /** Single header pin only: the header it belongs to ("Expansion header J4"). */
  group?: string;
  /** In the `board` node's local coordinates (meters). */
  position: [number, number, number];
  normal: [number, number, number];
}

export interface BoardMap {
  version: number;
  source: string;
  boards: Partial<Record<BoardId, { connectors: Connector[] }>>;
}

let cached: Promise<BoardMap> | null = null;

/** Fetches the map once; a failed fetch is not cached so a retry can succeed. */
export function loadBoardMap(): Promise<BoardMap> {
  cached ??= fetch(siteAssetUrl("/models/xrp/board-map.json"))
    .then((r) => {
      if (!r.ok) throw new Error(`board-map.json: HTTP ${r.status}`);
      return r.json() as Promise<BoardMap>;
    })
    .catch((e) => {
      cached = null;
      throw e;
    });
  return cached;
}

/** The connectors of the board with this id; no info yet means the current controller. */
export function connectorsFor(map: BoardMap, boardId: BoardId | null): Connector[] {
  return map.boards[boardId ?? "xrp-2350"]?.connectors ?? [];
}

/** Convenience: connectors for a robot's `info()` (null = no session info yet). */
export function connectorsForInfo(map: BoardMap, info: RobotInfo | null): Connector[] {
  if (!info) return connectorsFor(map, null);
  const id = boardIdFor(info);
  return id ? connectorsFor(map, id) : []; // unknown model: no connector map
}

/** Name shown in lists: header pins add their header and pin ("GND (J4 pin 3)"). */
export function connectorTitle(c: Connector): string {
  return c.pin ? `${c.label} (${c.ref} pin ${c.pin})` : c.label;
}
