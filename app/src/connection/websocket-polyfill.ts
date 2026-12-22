/**
 * `WebSocket` for the Electron main process, whose Node version has none
 * (see `specs/connection.md` → "app/src/connection/websocket-polyfill.ts").
 * Core's `WebSocketTransport` takes the class from `globalThis`.
 */
import { WebSocket as WsWebSocket } from "ws";

/** `ws` with compression off: the robot's small server does not support it. */
class PlainWebSocket extends WsWebSocket {
  constructor(url: string) {
    super(url, { perMessageDeflate: false });
  }
}

/** Sets `globalThis.WebSocket` when the runtime does not provide one. */
export function installWebSocket(): void {
  const g = globalThis as unknown as { WebSocket?: unknown };
  g.WebSocket ??= PlainWebSocket;
}
