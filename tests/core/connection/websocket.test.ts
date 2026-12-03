// Tests for core/src/connection/transports/websocket.ts and BaseTransport
// (specs/connection.md → Tests → websocket.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BaseTransport,
  RobotBusyError,
  TransportClosedError,
  WebSocketTransport,
  type CloseReason,
} from "../../../core/src/index";

/** Minimal stand-in for the standard WebSocket; the test drives the "robot" side. */
class MockWebSocket {
  static instances: MockWebSocket[] = [];
  binaryType = "blob";
  readyState = 0;
  onopen: ((ev: unknown) => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  readonly sent: (string | Uint8Array)[] = [];

  constructor(readonly url: string) {
    MockWebSocket.instances.push(this);
  }

  send(data: string | Uint8Array): void {
    this.sent.push(data);
  }

  close(code = 1000, reason = ""): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    setTimeout(() => this.onclose?.({ code, reason }), 0);
  }

  // Robot side -------------------------------------------------------------
  serverOpen(): void {
    this.readyState = 1;
    this.onopen?.({});
  }
  serverClose(code: number, reason = ""): void {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
  serverSend(bytes: number[]): void {
    this.onmessage?.({ data: Uint8Array.from(bytes).buffer });
  }
}

const lastSocket = () => MockWebSocket.instances[MockWebSocket.instances.length - 1];

beforeEach(() => {
  MockWebSocket.instances = [];
  vi.stubGlobal("WebSocket", MockWebSocket);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Opens a transport against the mock (busy window shortened for speed). */
async function openTransport(opts: { takeover?: boolean } = {}) {
  const t = new WebSocketTransport({ host: "10.0.0.2", clientId: "client 1", busyWindowMs: 20, ...opts });
  const opening = t.open();
  lastSocket().serverOpen();
  await opening;
  return { t, ws: lastSocket() };
}

describe("WebSocketTransport", () => {
  it("connects to the console URL with client id and takeover flag", async () => {
    const { t, ws } = await openTransport({ takeover: true });
    expect(ws.url).toBe("ws://10.0.0.2/xrp/console?client=client%201&takeover=1");
    expect(ws.binaryType).toBe("arraybuffer");
    expect(t.isOpen).toBe(true);
    expect(t.kind).toBe("wifi");
    expect(t.interruptStopsProgram).toBe(true);
  });

  it("open() rejects with RobotBusyError when the robot closes with 4001 right after open", async () => {
    const t = new WebSocketTransport({ host: "10.0.0.2", clientId: "c" });
    const opening = t.open();
    const ws = lastSocket();
    ws.serverOpen();
    ws.serverClose(4001, "busy");
    await expect(opening).rejects.toBeInstanceOf(RobotBusyError);
    expect(t.isOpen).toBe(false);
  });

  it("open() rejects with TransportClosedError when the socket fails", async () => {
    const t = new WebSocketTransport({ host: "10.0.0.2", clientId: "c" });
    const opening = t.open();
    lastSocket().serverClose(1006);
    await expect(opening).rejects.toBeInstanceOf(TransportClosedError);
  });

  it("maps later close codes to reasons", async () => {
    const cases: [number, CloseReason["code"]][] = [
      [4002, "taken_over"],
      [4003, "error"],
      [1000, "user"],
      [1006, "device_lost"],
    ];
    for (const [code, expected] of cases) {
      const { t, ws } = await openTransport();
      const reasons: CloseReason[] = [];
      t.onClose((r) => reasons.push(r));
      ws.serverClose(code);
      expect(reasons.map((r) => r.code)).toEqual([expected]);
      if (code === 4003) expect(reasons[0].message).toBe("The robot's console is on Bluetooth (bluetooth_when_wifi)");
      expect(t.isOpen).toBe(false);
    }
  });

  it("interrupt() sends the text frame 'I'", async () => {
    const { t, ws } = await openTransport();
    await t.interrupt();
    expect(ws.sent).toEqual(["I"]);
  });

  it("markLost() closes with device_lost", async () => {
    const { t } = await openTransport();
    const reasons: CloseReason[] = [];
    t.onClose((r) => reasons.push(r));
    t.markLost();
    expect(reasons.map((r) => r.code)).toEqual(["device_lost"]);
    await expect(t.write(Uint8Array.of(1))).rejects.toBeInstanceOf(TransportClosedError);
  });

  it("writes binary frames of at most 1024 bytes and delivers binary messages", async () => {
    const { t, ws } = await openTransport();
    const received: number[] = [];
    t.onData((d) => received.push(...d));
    await t.write(new Uint8Array(2500).fill(7));
    expect(ws.sent.map((d) => (typeof d === "string" ? -1 : d.length))).toEqual([1024, 1024, 452]);
    ws.serverSend([0x41, 0x42]);
    expect(received).toEqual([0x41, 0x42]);
  });

  it("close() is idempotent and fires onClose once with user", async () => {
    const { t } = await openTransport();
    const reasons: CloseReason[] = [];
    t.onClose((r) => reasons.push(r));
    await t.close();
    await t.close();
    await new Promise((r) => setTimeout(r, 5));
    expect(reasons.map((r) => r.code)).toEqual(["user"]);
  });
});

/** A transport with tiny pieces and slow writes, to observe the queue. */
class SlowTransport extends BaseTransport {
  readonly kind = "usb" as const;
  readonly maxWriteChunk = 4;
  readonly interruptStopsProgram = true;
  readonly pieces: number[][] = [];
  inFlight = 0;
  maxInFlight = 0;

  protected async openImpl(): Promise<void> {}
  protected async closeImpl(): Promise<void> {}
  async interrupt(): Promise<void> {}
  protected async writeChunk(piece: Uint8Array): Promise<void> {
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    await new Promise((r) => setTimeout(r, 2));
    this.pieces.push([...piece]);
    this.inFlight--;
  }
}

describe("BaseTransport", () => {
  it("splits writes into maxWriteChunk pieces, in order, never two in flight", async () => {
    const t = new SlowTransport();
    await t.open();
    await Promise.all([t.write(Uint8Array.of(1, 2, 3, 4, 5, 6)), t.write(Uint8Array.of(7, 8, 9))]);
    expect(t.pieces).toEqual([[1, 2, 3, 4], [5, 6], [7, 8, 9]]);
    expect(t.maxInFlight).toBe(1);
  });

  it("rejects writes on a closed transport", async () => {
    const t = new SlowTransport();
    await expect(t.write(Uint8Array.of(1))).rejects.toBeInstanceOf(TransportClosedError);
  });
});
