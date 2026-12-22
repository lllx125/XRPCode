import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ReactThreeTestRenderer from "@react-three/test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Modules owned by other agents / the GPU: replaced by small fakes.
const fetchRobotStatus = vi.fn(async () => ({ wifi: { ssid: "RedRover", ip: "10.0.0.5", rssi: -61 } }));
// Mocked by file path: the tests directory has no `@xrpcode/core` link of its own, and the
// mock must name the same file the components import (web/node_modules/@xrpcode/core -> core).
vi.mock("../../../core/src/index.ts", async (original) => ({ ...(await original<object>()), fetchRobotStatus: (...a: unknown[]) => (fetchRobotStatus as any)(...a) }));
vi.mock("@/robot-setup/board", () => ({ boardIdFor: () => "xrp-2350" }));
vi.mock("@/xrp-local/install", () => ({ SERVICE_VERSION: "1.0.0" }));
vi.mock("@/connection/react", async () => {
  const { createContext } = await import("react");
  return { ThumbnailContext: createContext(() => null) };
});
vi.mock("@/site/theme", () => ({ useTheme: () => ({ theme: "light", resolved: "light", setTheme() {} }) }));
// The canvas needs WebGL; the page logic is tested around it.
// The fake Scene also acts like the canvas for its children: it reads the props of the
// `RobotModel` child (the one with `onBoard`), hands it a fake board (as the real model does
// once loaded), and exposes a `capture` spy through the ref.
const sceneMock = vi.hoisted(() => ({
  robotModelProps: null as null | Record<string, any>,
  capture: undefined as undefined | ((from?: string) => Promise<Blob>),
}));
vi.mock("@/twin/Scene", async () => {
  const React = await import("react");
  const THREE = await import("three");
  const Scene = React.forwardRef(function Scene({ children }: { children?: React.ReactNode }, ref: React.Ref<unknown>) {
    React.useImperativeHandle(ref, () => ({ capture: (from?: string) => sceneMock.capture?.(from) }), []);
    const robotModel = React.Children.toArray(children).find(
      (c): c is React.ReactElement<any> => React.isValidElement(c) && typeof (c.props as any).onBoard === "function",
    );
    sceneMock.robotModelProps = robotModel?.props ?? null;
    const board = React.useMemo(() => new THREE.Object3D(), []);
    React.useEffect(() => {
      (robotModel?.props as any)?.onBoard(board);
    }, [board]); // eslint-disable-line react-hooks/exhaustive-deps
    return <div data-testid="scene" />;
  });
  return { Scene };
});
const saveThumbnail = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/twin/thumbnail", () => ({ saveThumbnail }));
// A stand-in import dialog whose Save reports a model (the real one needs a worker and WebGL).
vi.mock("@/twin/ImportModelDialog", () => ({
  ImportModelDialog: ({ onSaved }: { onSaved(m: unknown): void }) => (
    <button
      type="button"
      onClick={() =>
        onSaved({
          sha256: "ab", name: "m.glb", bytes: 1,
          transform: { scale: 1, rotation: [0, 0, 0], position: [0, 0, 0] },
          board: { position: [0, 0.06, 0], rotation: [0, 0, 0] },
        })
      }
    >
      Mock save
    </button>
  ),
}));

import { Connectors } from "@/twin/Connectors";
import { MotorContextMenu } from "@/twin/MotorContextMenu";
import { ConnectorPopover } from "@/twin/ConnectorPopover";
import { DigitalTwin } from "@/twin/DigitalTwin";
import { StatusPanel } from "@/twin/StatusPanel";
import type { Connector } from "@/twin/board-map";
import { DEFAULT_BOARD_PLACEMENT, emptyTwin, type TwinFile } from "@/twin/twin-file";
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
      <Connectors connectors={CONNECTORS} selectedId={null} onSelect={onSelect} />,
    );
    const marker = r.scene.findByProps({ name: "servo_1" });
    expect(r.scene.findAll((o) => o.type === "Mesh" && !!o.props.name)).toHaveLength(3);
    await r.fireEvent(marker, "click");
    expect(onSelect).toHaveBeenCalledWith("servo_1");
  });
});

describe("DigitalTwin", () => {
  it("has no Notes button, puts the Chassis select first and explains Set cover photo", async () => {
    render(<DigitalTwin robot={robot()} />);
    const select = await screen.findByLabelText("Chassis");
    const add = screen.getByRole("button", { name: "Add motor" });
    expect(select.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Notes" })).toBeNull();
    expect(screen.getByRole("button", { name: "Set cover photo" })).toHaveAccessibleDescription(/Connection page/);
    expect(screen.queryByText("Model credits")).toBeNull();
  });

  it("ConnectorPopover saves a note", () => {
    const onSave = vi.fn();
    render(<ConnectorPopover connector={CONNECTORS[2]} readOnly={false} onSave={onSave} onDelete={() => {}} onClose={() => {}} />);
    const popover = screen.getByRole("dialog", { name: "Servo 1" });
    expect(within(popover).getByText("Servo.get_default_servo(1)")).toBeInTheDocument();
    fireEvent.change(within(popover).getByLabelText(/^Note/), { target: { value: "Claw" } });
    fireEvent.click(within(popover).getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith({ text: "Claw" });
  });

  it("Add motor shows the two motor pictures and adds an unconnected motor", async () => {
    render(<DigitalTwin robot={robot()} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Add motor" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Add motor" }));
    const menu = await screen.findByRole("menu", { name: "Add motor" });
    expect(within(menu).getAllByRole("menuitem").map((b) => b.textContent)).toEqual(["XRP motor", "N20 motor"]);
    expect(menu.querySelectorAll("img")).toHaveLength(2);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "N20 motor" }));
    const motors = JSON.parse(localStorage.getItem("xrpcode.twin.rid")!).motors;
    expect(motors).toEqual([expect.objectContaining({ id: "m1", type: "n20", port: null, label: "Motor 1" })]);
    expect(screen.queryByRole("menu", { name: "Add motor" })).toBeNull();
  });

  it("has no Reset view button and offers Set cover photo", async () => {
    render(<DigitalTwin robot={robot()} />);
    expect(await screen.findByRole("button", { name: "Set cover photo" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /reset view/i })).toBeNull();
  });

  it("Custom robot without a file asks for one, and Back keeps the chassis", async () => {
    render(<DigitalTwin robot={robot()} />);
    const select = await screen.findByLabelText("Chassis");
    expect(select).toHaveValue("standard");
    fireEvent.change(select, { target: { value: "custom" } });
    const prompt = await screen.findByRole("dialog", { name: "Custom robot" });
    expect(within(prompt).getByRole("button", { name: "Choose file" })).toBeInTheDocument();
    fireEvent.click(within(prompt).getByRole("button", { name: "Back" }));
    expect(screen.queryByRole("dialog", { name: "Custom robot" })).toBeNull();
    expect(screen.getByLabelText("Chassis")).toHaveValue("standard");
  });

  it("No chassis is saved to the twin", async () => {
    render(<DigitalTwin robot={robot()} />);
    fireEvent.change(await screen.findByLabelText("Chassis"), { target: { value: "none" } });
    expect(JSON.parse(localStorage.getItem("xrpcode.twin.rid")!).chassis).toBe("none");
  });

  it("shows the banner when the custom model is not on the robot or cached (#141)", async () => {
    cacheTwin({
      chassis: "custom",
      model: { sha256: "ff", name: "my-xrp.glb", bytes: 1, transform: { scale: 1, rotation: [0, 0, 0], position: [0, 0, 0] }, board: { position: [0, 0, 0], rotation: [0, 0, 0] } },
    });
    render(<DigitalTwin robot={robot()} />);
    expect(await screen.findByText(/my-xrp\.glb\) is not on the robot/)).toBeInTheDocument();
  });

  it("is read-only without a robot id", async () => {
    render(<DigitalTwin robot={robot({ robotId: null, session: null, state: "disconnected" })} />);
    expect(await screen.findByText("Connect once to customize this robot.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add motor" })).toBeNull();
  });
});

describe("DigitalTwin board reset and cover photo (#113, #115)", () => {
  beforeEach(() => {
    saveThumbnail.mockClear();
    sceneMock.capture = undefined;
    sceneMock.robotModelProps = null;
  });

  it("Replace file resets a moved board to the default placement and selects it in translate mode (#113)", async () => {
    const MOVED = { position: [0.1, 0.2, 0.3] as [number, number, number], rotation: [0, 1, 0] as [number, number, number] };
    cacheTwin({
      chassis: "custom",
      model: { sha256: "ab", name: "m.glb", bytes: 1, transform: { scale: 1, rotation: [0, 0, 0], position: [0, 0, 0] }, board: MOVED },
    });
    render(<DigitalTwin robot={robot()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Replace file" }));
    fireEvent.click(await screen.findByRole("button", { name: "Mock save" }));
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem("xrpcode.twin.rid")!).model.board).toEqual(DEFAULT_BOARD_PLACEMENT),
    );
    // The board is selected with the move gizmo (translate): the status chip says so.
    expect(await screen.findByText(/Moving/)).toBeInTheDocument();
  });

  it("a manual cover set while the automatic 3 s timer is pending is never overwritten (#115)", async () => {
    sceneMock.capture = async () => new Blob(["x"], { type: "image/png" });
    render(<DigitalTwin robot={robot()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Set cover photo" }));
    await waitFor(() => expect(saveThumbnail).toHaveBeenCalledTimes(1)); // the manual one
    await new Promise((r) => setTimeout(r, 3300)); // let the automatic timer fire
    expect(saveThumbnail).toHaveBeenCalledTimes(1);
  }, 10_000);
});

describe("MotorContextMenu", () => {
  const m = { id: "m1", type: "n20" as const, port: "motor_3", label: "Lift", position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number] };
  it("deletes the motor and offers Disconnect only when connected", () => {
    const onDelete = vi.fn();
    const onDisconnect = vi.fn();
    const { rerender } = render(<MotorContextMenu motor={m} portLabel="Motor 3" at={{ x: 10, y: 10 }} onDisconnect={onDisconnect} onDelete={onDelete} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("menuitem", { name: "Disconnect" }));
    expect(onDisconnect).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete motor" }));
    expect(onDelete).toHaveBeenCalled();
    rerender(<MotorContextMenu motor={{ ...m, port: null }} portLabel={null} at={{ x: 10, y: 10 }} onDisconnect={onDisconnect} onDelete={onDelete} onClose={() => {}} />);
    expect(screen.queryByRole("menuitem", { name: "Disconnect" })).toBeNull();
  });
});

describe("StatusPanel", () => {
  it("shows SSID, IP, Wireless mode from info()/config and fetches /xrp/status once", async () => {
    const r = robot();
    (r.session as any).readFile = async () => new TextEncoder().encode(JSON.stringify({ version: 1, wifi: { ssid: "RedRover", password: "pw", enabled: true }, bluetooth_when_wifi: false }));
    render(<StatusPanel robot={r} />);
    expect(await screen.findByText("RedRover")).toBeInTheDocument();
    expect(screen.getAllByText("10.0.0.5").length).toBeGreaterThan(0);
    expect(await screen.findByText("-61 dBm")).toBeInTheDocument();
    const modeRow = await screen.findByText("Wireless mode");
    expect(modeRow.parentElement).toHaveTextContent("Wi-Fi");
    expect(screen.getByText(/update available/)).toBeInTheDocument();
    expect(fetchRobotStatus).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(fetchRobotStatus).toHaveBeenCalledTimes(2);
  });
});
