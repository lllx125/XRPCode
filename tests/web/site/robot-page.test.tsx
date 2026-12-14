import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@xrpcode/core", async () => (await import("./mock-modules")).core);
vi.mock("@/connection/react", async () => (await import("./mock-modules")).connectionReact);
vi.mock("@/control/ControlBridge", async () => (await import("./mock-modules")).controlBridge);
vi.mock("@/robot-setup/UpdatePrompt", async () => (await import("./mock-modules")).updatePrompt);
vi.mock("@/components/connection/ConnectPrompt", async () => (await import("./mock-modules")).connectPrompt);
vi.mock("@/components/connection/RobotCard", async () => (await import("./mock-modules")).robotCard);
vi.mock("@/vendor/xrpweb/locales/en/en.json", () => ({ default: {} }));
vi.mock("@/vendor/xrpweb/locales/es/es.json", () => ({ default: {} }));
vi.mock("@/vendor/xrpweb/locales/en/blockly.json", () => ({ default: {} }));
vi.mock("@/vendor/xrpweb/locales/es/blockly.json", () => ({ default: {} }));
vi.mock("@/coding/CodingPanel", async () => ({ default: (await import("./mock-modules")).codingPanel.CodingPanel }));
vi.mock("@/twin/DigitalTwin", () => ({ DigitalTwin: () => <div>DIGITAL-TWIN</div> }));
vi.mock("@/twin/ThumbnailProvider", () => ({ TwinThumbnailProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
const setAssetOrigin = vi.hoisted(() => vi.fn());
vi.mock("@/site/asset-url", () => ({ setAssetOrigin, assetOrigin: () => "https://site.example", siteAssetUrl: (p: string) => p }));
vi.mock("@/control/ControlPanel", async () => (await import("./mock-modules")).controlPanel);
vi.mock("@/components/connection/ConnectionTab", async () => (await import("./mock-modules")).connectionTab);

import { RobotPageApp } from "../../../web/src/robot-page/main";
import { useConnection, useRobot, useControl } from "./mock-modules";

const robot = { id: "id1", shortId: "0c85e", name: "alice", model: "XRP", transports: {}, best: null, connection: { transport: "wifi", pinned: true, state: "connected" }, running: false, lastSeen: 1 };

beforeEach(() => {
  (window as any).__XRP_ROBOT__ = { robotPageVersion: 1 };
  useConnection.mockReturnValue({ mode: "robotPage", robots: [robot], connect: vi.fn(async () => ({})) } as any);
  useRobot.mockReturnValue({ robots: [robot], robot, session: null, state: "connected" });
  useControl.mockReturnValue({ listening: false, gamepadName: null });
  setPhone(false);
  setAssetOrigin.mockClear();
});

/** Mocks `matchMedia`: the phone query matches iff `phone`. */
function setPhone(phone: boolean) {
  window.matchMedia = (() => ({ matches: phone, addEventListener() {}, removeEventListener() {} })) as any;
}

describe("robot-page bundle", () => {
  it("phone: renders Control only with no bottom tab bar or Connection/Code/Twin/Agent links (#135)", async () => {
    setPhone(true);
    window.location.hash = "";
    const { unmount } = render(<RobotPageApp />);
    expect(await screen.findByText("CONTROL-PANEL")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /XRPCode/ })).toHaveAttribute(
      "href",
      "https://xrpcode.cornellcuprobotics.com/",
    );
    expect(screen.queryByTestId("bottom-bar")).toBeNull();
    for (const name of ["Code", "Control", "Robot", "Agent", "Connection"]) {
      expect(screen.queryByRole("link", { name })).toBeNull();
    }
    unmount();

    window.location.hash = "#/connection";
    render(<RobotPageApp />);
    expect(await screen.findByText("CONTROL-PANEL")).toBeInTheDocument();
    expect(window.location.hash).toBe("#/control");
  });

  it("laptop: all 5 SUBPAGES links in order, #/code default, #/twin and #/agent available (#87)", async () => {
    window.location.hash = "";
    const { unmount } = render(<RobotPageApp />);
    expect(await screen.findByText("CODING-PANEL")).toBeInTheDocument();
    expect(window.location.hash).toBe("#/code");
    const names = screen.getAllByRole("link").map((l) => l.textContent);
    expect(names.indexOf("Code")).toBeGreaterThanOrEqual(0);
    expect(names.indexOf("Code")).toBeLessThan(names.indexOf("Control"));
    expect(names.indexOf("Control")).toBeLessThan(names.indexOf("Robot"));
    expect(names.indexOf("Robot")).toBeLessThan(names.indexOf("Agent"));
    expect(names.indexOf("Agent")).toBeLessThan(names.indexOf("Connection"));
    expect(screen.getByRole("link", { name: /XRPCode/ })).toHaveAttribute("href", "https://xrpcode.cornellcuprobotics.com/");
    expect(screen.getByRole("link", { name: "XRPVibe" })).toHaveAttribute(
      "href",
      "https://xrpcode.cornellcuprobotics.com/download",
    );
    expect(setAssetOrigin).toHaveBeenCalledWith(new URL(import.meta.url).origin);
    unmount();

    window.location.hash = "#/twin";
    const r2 = render(<RobotPageApp />);
    expect(await screen.findByText("DIGITAL-TWIN")).toBeInTheDocument();
    r2.unmount();

    window.location.hash = "#/agent";
    render(<RobotPageApp />);
    expect(await screen.findByRole("link", { name: "Download the XRPVibe app" })).toHaveAttribute(
      "href",
      "https://xrpcode.cornellcuprobotics.com/download",
    );
  });

  it("posts the loaded message to its opener exactly once", async () => {
    const postMessage = vi.fn();
    Object.defineProperty(window, "opener", { value: { postMessage }, configurable: true });
    window.location.hash = "";
    const { rerender } = render(<RobotPageApp />);
    expect(await screen.findByText("CODING-PANEL")).toBeInTheDocument();
    rerender(<RobotPageApp />);
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledWith({ type: "xrp-robot-page-loaded", id: "id1", name: "alice" }, "*");
    Object.defineProperty(window, "opener", { value: null, configurable: true });
  });
});
