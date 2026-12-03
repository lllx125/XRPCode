import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ReactThreeTestRenderer from "@react-three/test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Modules owned by other agents / the GPU: replaced by small fakes.
const fetchRobotStatus = vi.fn(async () => ({ wifi: { ssid: "RedRover", ip: "10.0.0.5", rssi: -61 } }));
// Mocked by file path: the tests directory has no `@xrpcode/core` link of its own, and the
// mock must name the same file the components import (web/node_modules/@xrpcode/core -> core).
vi.mock("../../../core/src/index.ts", () => ({ fetchRobotStatus: (...a: unknown[]) => (fetchRobotStatus as any)(...a) }));
vi.mock("@/robot-setup/board", () => ({ boardIdFor: () => "xrp-2350" }));
vi.mock("@/xrp-local/install", () => ({ SERVICE_VERSION: "1.0.0" }));
vi.mock("@/connection/react", async () => {
  const { createContext } = await import("react");
  return { ThumbnailContext: createContext(() => null) };
});
vi.mock("@/site/theme", () => ({ useTheme: () => ({ theme: "light", resolved: "light", setTheme() {} }) }));
// The canvas needs WebGL; the page logic is tested around it.
vi.mock("@/twin/Scene", () => ({ Scene: () => <div data-testid="scene" /> }));

import { Connectors } from "@/twin/Connectors";
import { DigitalTwin } from "@/twin/DigitalTwin";
import { StatusPanel } from "@/twin/StatusPanel";
import type { Connector } from "@/twin/board-map";
import { emptyTwin, type TwinFile } from "@/twin/twin-file";
import type { CurrentRobot } from "@/site/RobotContext";

const conn = (id: string, label: string, kind: Connector["kind"], extra: Partial<Connector> = {}): Connector => ({
  id, ref: "J0", label, kind, pins: [], position: [0, 0, 0], normal: [0, 1, 0], ...extra,
});
const CONNECTORS = [
  conn("motor_l", "Motor L", "motor", { motorIndex: 1 }),
  conn("motor_3", "Motor 3", "motor", { motorIndex: 3 }),
  conn("servo_1", "Servo 1", "servo", { servoIndex: 1 }),
];

const info = {
  id: "rid", shortId: "1234", name: "Alice", model: "RP2350", firmware: "2.0", xrplib: "2.2.3", service: "0.9.0",
  wifi: { configured: true, ssid: "RedRover", connected: true, ip: "10.0.0.5" },
};

function robot(over: Partial<CurrentRobot> = {}): CurrentRobot {
  return {
    slug: "alice-1234",
    robotId: "rid",
    state: "connected",
    summary: { running: false, name: "Alice", connection: { transport: "wifi", pinned: false, state: "connected" }, transports: { wifi: { available: true, detail: "10.0.0.5" } } } as never,
    session: { running: false, info: async () => info, readFile: async () => { throw new Error("not_found"); }, writeFile: async () => {} } as never,
    ...over,
  };
}

function cacheTwin(t: Partial<TwinFile>) {
  localStorage.setItem("xrpcode.twin.rid", JSON.stringify({ ...emptyTwin(), updated: 5, ...t }));
}

beforeEach(() => {
  localStorage.clear();
  fetchRobotStatus.mockClear();
  globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ version: 1, source: "t", boards: { "xrp-2350": { connectors: CONNECTORS } } }))) as never;
});

describe("Connectors (R3F test renderer)", () => {
  it("renders one marker per connector and reports clicks", async () => {
    const onSelect = vi.fn();
    const r = await ReactThreeTestRenderer.create(
      <Connectors connectors={CONNECTORS} noted={new Set()} selectedId={null} onSelect={onSelect} />,
    );
    const marker = r.scene.findByProps({ name: "servo_1" });
    expect(r.scene.findAll((o) => o.type === "Mesh" && !!o.props.name)).toHaveLength(3);
    await r.fireEvent(marker, "click");
    expect(onSelect).toHaveBeenCalledWith("servo_1");
  });
});

describe("DigitalTwin", () => {
  it("opens a connector from the notes list and saving a note updates the twin", async () => {
    render(<DigitalTwin robot={robot()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Notes" }));
    const drawer = await screen.findByRole("complementary", { name: "Notes" });
    await waitFor(() => within(drawer).getByRole("button", { name: "Servo 1" }));
    fireEvent.click(within(drawer).getByRole("button", { name: "Servo 1" }));
    const popover = await screen.findByRole("dialog", { name: "Servo 1" });
    expect(within(popover).getByText("Servo.get_default_servo(1)")).toBeInTheDocument();
    fireEvent.change(within(popover).getByLabelText(/^Note/), { target: { value: "Claw" } });
    fireEvent.click(within(popover).getByRole("button", { name: "Save" }));
    expect(JSON.parse(localStorage.getItem("xrpcode.twin.rid")!).notes.servo_1.text).toBe("Claw");
  });

  it("Add motor lists only free motor ports", async () => {
    cacheTwin({ motors: [{ id: "m1", type: "n20", port: "motor_3", label: "", position: [0, 0, 0], rotation: [0, 0, 0] }] });
    render(<DigitalTwin robot={robot()} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Add motor" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Add motor" }));
    const dialog = await screen.findByRole("dialog", { name: "Add motor" });
    const options = within(within(dialog).getByLabelText("Port")).getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(["Motor L", "Not connected"]);
  });

  it("shows the banner when the custom model is not stored on this computer", async () => {
    cacheTwin({
      model: { sha256: "ff", name: "my-xrp.glb", bytes: 1, transform: { scale: 1, rotation: [0, 0, 0], position: [0, 0, 0] }, board: { position: [0, 0, 0], rotation: [0, 0, 0] } },
    });
    render(<DigitalTwin robot={robot()} />);
    expect(await screen.findByText(/my-xrp\.glb\) is on another computer/)).toBeInTheDocument();
  });

  it("is read-only without a robot id", async () => {
    render(<DigitalTwin robot={robot({ robotId: null, session: null, state: "disconnected" })} />);
    expect(await screen.findByText("Connect once to customize this robot.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add motor" })).toBeNull();
  });
});

describe("StatusPanel", () => {
  it("shows SSID and IP from info() and fetches /xrp/status once", async () => {
    render(<StatusPanel robot={robot()} />);
    expect(await screen.findByText("RedRover")).toBeInTheDocument();
    expect(screen.getAllByText("10.0.0.5").length).toBeGreaterThan(0);
    expect(await screen.findByText("-61 dBm")).toBeInTheDocument();
    expect(screen.getByText(/update available/)).toBeInTheDocument();
    expect(fetchRobotStatus).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(fetchRobotStatus).toHaveBeenCalledTimes(2);
  });
});
