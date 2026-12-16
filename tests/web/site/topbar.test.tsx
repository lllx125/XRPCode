import { act, render, screen } from "@testing-library/react";
import { createRoutesStub, MemoryRouter } from "react-router";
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

import { SiteHeader } from "../../../web/src/site/SiteHeader";
import { TopBar } from "../../../web/src/site/TopBar";
import { ThemeProvider } from "../../../web/src/site/theme";
import { useControl } from "./mock-modules";

function mockWidth(narrow: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: query.includes("max-width: 639px") ? narrow : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as any;
}

const stop = vi.fn(async () => {});
const robot = (running: boolean): any => ({
  slug: "alice-0c85e",
  summary: { id: "id1", shortId: "0c85e", name: "alice", model: "XRP", connection: { transport: "usb", pinned: false, state: "connected" }, running },
  session: { running, stop, transportKind: "usb" },
  state: "connected",
  robotId: "id1",
});

function renderBar(r: any, path = "/robot/alice-0c85e/twin", appMode = false) {
  const Stub = createRoutesStub([{ path: "*", Component: () => <TopBar robot={r} appMode={appMode} /> }]);
  return render(
    <ThemeProvider>
      <Stub initialEntries={[path]} />
    </ThemeProvider>,
  );
}

beforeEach(() => {
  mockWidth(false);
  useControl.mockReturnValue({ listening: false, gamepadName: null });
  stop.mockClear();
});

describe("TopBar", () => {
  it("links to the Download page (XRPVibe) in browser mode only", async () => {
    const { unmount } = renderBar(robot(false));
    expect(await screen.findByRole("link", { name: "XRPVibe" })).toHaveAttribute("href", "/download");
    unmount();
    const r2 = render(
      <MemoryRouter initialEntries={["/control"]}>
        <ThemeProvider>
          <TopBar robot={robot(false)} basePath="" homeHref="https://xrpcode.cornellcuprobotics.com/" />
        </ThemeProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByRole("link", { name: "XRPVibe" })).toHaveAttribute(
      "href",
      "https://xrpcode.cornellcuprobotics.com/download",
    );
    r2.unmount();
    renderBar(robot(false), "/robot/alice-0c85e/twin", true);
    await screen.findByRole("link", { name: "Robot" });
    expect(screen.queryByRole("link", { name: "XRPVibe" })).toBeNull();
  });

  it("hides the Download link on mobile phones (#123)", async () => {
    mockWidth(true);
    renderBar(robot(false));
    await screen.findByTestId("status-chip");
    expect(screen.queryByRole("link", { name: "XRPVibe" })).toBeNull();
  });

  it("highlights the current subpage link", async () => {
    renderBar(robot(false));
    const twin = await screen.findByRole("link", { name: "Robot" });
    expect(twin).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Code" })).not.toHaveAttribute("aria-current");
  });

  it("shows Stop only while running, and Stop calls session.stop()", async () => {
    const { unmount } = renderBar(robot(false));
    await screen.findByRole("link", { name: "Code" });
    expect(screen.queryByText("Stop")).toBeNull();
    unmount();
    renderBar(robot(true));
    await act(async () => (await screen.findByText("Stop")).click());
    expect(stop).toHaveBeenCalled();
  });

  it("renders no bottom tab bar or subpage tabs at 375 px width (#135)", async () => {
    mockWidth(true);
    renderBar(robot(false));
    await screen.findByTestId("status-chip");
    expect(screen.queryByTestId("bottom-bar")).toBeNull();
    for (const name of ["Code", "Control", "Robot", "Agent", "Connection"]) {
      expect(screen.queryByRole("link", { name })).toBeNull();
    }
  });

  it("shows the lock on Agent in browser mode only", async () => {
    const { unmount } = renderBar(robot(false), "/robot/alice-0c85e/code", false);
    expect(await screen.findByTestId("lock-agent")).toBeInTheDocument();
    unmount();
    renderBar(robot(false), "/robot/alice-0c85e/code", true);
    await screen.findByRole("link", { name: "Agent" });
    expect(screen.queryByTestId("lock-agent")).toBeNull();
  });

  it("shows the gamepad icon only while the control bridge is listening", async () => {
    const { unmount } = renderBar(robot(false));
    await screen.findByRole("link", { name: "Code" });
    expect(screen.queryByTestId("gamepad-indicator")).toBeNull();
    unmount();
    useControl.mockReturnValue({ listening: true, gamepadName: "Xbox" });
    renderBar(robot(false));
    expect(await screen.findByTestId("gamepad-indicator")).toHaveAttribute("title", "Gamepad: Xbox");
  });

  it("shows the icon-only Docs link (#128)", async () => {
    const { unmount } = renderBar(robot(false));
    const docs = await screen.findByRole("link", { name: "Docs" });
    expect(docs).toHaveAttribute("href", "/docs");
    expect(docs.textContent).toBe("");
    unmount();
  });

  it("shows the Cup logo link on desktop and hides it on phones, in TopBar and SiteHeader (#144)", async () => {
    const name = "Cornell Cup Robotics home page";
    const header = () => (
      <MemoryRouter>
        <ThemeProvider>
          <SiteHeader />
        </ThemeProvider>
      </MemoryRouter>
    );
    // Desktop: both bars show the link to CUP_HOME_URL.
    const bar = renderBar(robot(false));
    expect(await screen.findByRole("link", { name })).toHaveAttribute("href", "https://cornellcuprobotics.com");
    bar.unmount();
    const site = render(header());
    expect(await screen.findByRole("link", { name })).toHaveAttribute("href", "https://cornellcuprobotics.com");
    site.unmount();
    // Phone: absent from both.
    mockWidth(true);
    const phoneBar = renderBar(robot(false));
    await screen.findByTestId("status-chip");
    expect(screen.queryByRole("link", { name })).toBeNull();
    phoneBar.unmount();
    render(header());
    await screen.findByRole("link", { name: "Docs" });
    expect(screen.queryByRole("link", { name })).toBeNull();
  });

  it("has no Help or Settings button", async () => {
    renderBar(robot(false));
    await screen.findByRole("link", { name: "Code" });
    expect(screen.queryByRole("button", { name: /help/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /settings/i })).toBeNull();
  });

  it("theme toggle: from system (light OS) the first click sets dark, the next sets light", async () => {
    localStorage.removeItem("xrpcode.theme"); // stored choice: system (default)
    renderBar(robot(false));
    const toggle = await screen.findByRole("button", { name: "Toggle theme" });
    act(() => toggle.click());
    expect(localStorage.getItem("xrpcode.theme")).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    act(() => toggle.click());
    expect(localStorage.getItem("xrpcode.theme")).toBe("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });
});
