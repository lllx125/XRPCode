// `useConnection().reconnect` in app mode with a pinned transport (#119), with the app client mocked.
import type { RobotSummary } from "@xrpcode/core";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

/** What the mocked app client answers; each test replaces `robotsQueue`. */
let robotsQueue: RobotSummary[][] = [];
const connectSpy = vi.fn(async (_key: string, _opts: unknown) => undefined);

vi.mock("@/connection/app-client", () => ({
  probeApp: vi.fn(async () => ({ version: "1.0.0", update: null })),
  AppClient: class {
    /** Each call returns the next queued list; the last one repeats. */
    async robots() {
      return robotsQueue.length > 1 ? robotsQueue.shift()! : robotsQueue[0];
    }
    connect = connectSpy;
    subscribe() {
      return () => undefined;
    }
    session() {
      return {};
    }
  },
}));

import { ConnectionProvider, useConnection, type ConnectionValue } from "@/connection/react";

const summary = (transports: RobotSummary["transports"]): RobotSummary => ({
  id: "bd545c596a4d500a",
  shortId: "d500a",
  name: "alice",
  model: "XRP",
  transports,
  best: "wifi",
  connection: null,
  running: null,
  lastSeen: null,
});

afterEach(() => {
  cleanup();
  connectSpy.mockClear();
});

describe("useConnection().reconnect in app mode with a transport (#119)", () => {
  it("does not connect while only Wi-Fi is available, and connects over USB once it is", async () => {
    const wifiOnly = summary({ wifi: { available: true, detail: "10.0.0.5" } });
    const withUsb = summary({ wifi: { available: true, detail: "10.0.0.5" }, usb: { available: true, detail: "COM3" } });
    // First poll: Wi-Fi only. Later polls: USB is back too.
    robotsQueue = [[wifiOnly], [withUsb]];
    let conn!: ConnectionValue;
    const Probe = () => {
      conn = useConnection();
      return null;
    };
    render(
      <ConnectionProvider>
        <Probe />
      </ConnectionProvider>,
    );
    await waitFor(() => expect(conn.mode).toBe("app"));
    robotsQueue = [[wifiOnly], [withUsb]];
    // The first poll sees Wi-Fi only, the retry one second later sees USB.
    await act(async () => {
      await conn.reconnect("bd545c596a4d500a", 10_000, { transport: "usb" }).catch(() => undefined);
    });
    expect(connectSpy).toHaveBeenCalledTimes(1);
    expect(connectSpy.mock.calls[0][1]).toMatchObject({ transport: "usb" });
  }, 15_000);
});
