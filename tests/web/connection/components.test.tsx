// Connection components with a mocked `useConnection` (RTL).
import type { RobotSummary } from "@xrpcode/core";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Environment } from "@/connection/environment";

// -- mocks --------------------------------------------------------------------

/** The value returned by the mocked `useConnection`; each test sets it. */
let conn: Record<string, unknown> = {};
vi.mock("@/connection/react", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/connection/react")>();
  return { ...orig, useConnection: () => conn };
});
vi.mock("@/xrp-local/wifi", async (importOriginal) => ({
  // Keep the real wifiFailureReason; only the robot calls are mocked.
  ...(await importOriginal<typeof import("@/xrp-local/wifi")>()),
  scanWifi: vi.fn(async () => []),
  setupWifi: vi.fn(),
}));
vi.mock("@/xrp-local/robot-config", () => ({ setName: vi.fn() }));
vi.mock("@/robot-setup/updates", () => ({ restart: vi.fn() }));
vi.mock("@/robot-setup/RobotSetupCard", () => ({ RobotSetupCard: () => <div data-testid="setup-card" /> }));
vi.mock("@/connection/app-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/connection/app-client")>()),
  launchApp: vi.fn(),
  waitForApp: vi.fn(async () => null),
}));

import { AppGate } from "@/components/connection/AppGate";
import { AppUpdateBanner, DISMISS_KEY } from "@/components/connection/AppUpdateBanner";
import { ConnectionPanel } from "@/components/connection/ConnectionPanel";
import { ConnectionTab } from "@/components/connection/ConnectionTab";
import { WifiSetupDialog } from "@/components/connection/WifiSetupDialog";
import { setupWifi } from "@/xrp-local/wifi";

// -- helpers ------------------------------------------------------------------

const env = (o: Partial<Environment> = {}): Environment => ({
  os: "windows",
  mobile: false,
  webSerial: true,
  webBluetooth: true,
  onRobotPage: false,
  appSupported: true,
  ...o,
});

const robot = (o: Partial<RobotSummary> = {}): RobotSummary => ({
  id: "bd545c596a4d500a",
  shortId: "d500a",
  name: "alice",
  model: "XRP",
  transports: {},
  best: null,
  connection: null,
  running: null,
  lastSeen: null,
  ...o,
});

const base = (o: Record<string, unknown> = {}) => ({
  mode: "browser",
  env: env(),
  ready: true,
  robots: [],
  connect: vi.fn(),
  disconnect: vi.fn(),
  switchTransport: vi.fn(),
  reconnect: vi.fn(),
  sessionFor: () => null,
  browser: { searchUsb: vi.fn(), searchBluetooth: vi.fn(), openRobotPage: vi.fn(), recentRobotPages: () => [] },
  recheckApp: vi.fn(async () => undefined),
  refresh: vi.fn(async () => undefined),
  ...o,
});

const inRouter = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

beforeEach(() => localStorage.clear());
afterEach(cleanup);

// -- AppGate ------------------------------------------------------------------

describe("AppGate", () => {
  const child = <div data-testid="child" />;

  it("shows the gate in browser mode where the app can run", () => {
    conn = base();
    render(<AppGate>{child}</AppGate>);
    expect(screen.queryByTestId("child")).toBeNull();
    expect(screen.getByText("Continue without the app")).toBeTruthy();
  });

  it.each([
    ["app mode", { mode: "app" }],
    ["robot page mode", { mode: "robotPage", env: env({ onRobotPage: true, appSupported: false }) }],
    ["an unsupported device", { env: env({ os: "ios", mobile: true, appSupported: false }) }],
  ])("renders its children in %s", (_n, o) => {
    conn = base(o);
    render(<AppGate>{child}</AppGate>);
    expect(screen.getByTestId("child")).toBeTruthy();
  });

  it("'Continue without the app' stores the skip flag and shows the children", () => {
    conn = base();
    render(<AppGate>{child}</AppGate>);
    fireEvent.click(screen.getByText("Continue without the app"));
    expect(screen.getByTestId("child")).toBeTruthy();
    expect(localStorage.getItem("xrpcode.appGate")).toBe("skip");
  });

  it("renders children when the skip flag was stored before", () => {
    localStorage.setItem("xrpcode.appGate", "skip");
    conn = base();
    render(<AppGate>{child}</AppGate>);
    expect(screen.getByTestId("child")).toBeTruthy();
  });
});

// -- ConnectionPanel ----------------------------------------------------------

describe("ConnectionPanel", () => {
  it("shows a USB + Bluetooth robot only in the USB row", () => {
    conn = base({
      robots: [
        robot({
          transports: { usb: { available: true, detail: "USB port 1" }, bluetooth: { available: true, detail: "XRP-d500a" } },
          best: "usb",
        }),
      ],
    });
    inRouter(<ConnectionPanel />);
    expect(screen.getByRole("region", { name: "Wire (USB)" }).textContent).toContain("alice");
    expect(screen.getByRole("region", { name: "Bluetooth" }).textContent).not.toContain("alice");
  });

  it("greys an offline remembered robot in its last row", () => {
    conn = base({ robots: [robot({ transports: { bluetooth: { available: false, detail: "" } } })] });
    inRouter(<ConnectionPanel />);
    const card = within(screen.getByRole("region", { name: "Bluetooth" }));
    expect(card.getByText("offline")).toBeTruthy();
    expect((card.getByRole("button", { name: /alice/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("iPhone browser mode: no Search buttons, only the Wi-Fi field", () => {
    conn = base({ env: env({ os: "ios", mobile: true, webSerial: false, webBluetooth: false, appSupported: false }) });
    inRouter(<ConnectionPanel />);
    expect(screen.queryByText("Search USB")).toBeNull();
    expect(screen.queryByText("Search Bluetooth")).toBeNull();
    expect(screen.getByLabelText(/Robot name or address/)).toBeTruthy();
  });
});

// -- AppUpdateBanner (#49) ---------------------------------------------------

describe("AppUpdateBanner", () => {
  const update = { version: "9.0.0", url: "https://example.test/app-v9" };

  it("renders nothing in browser mode or when the app is up to date", () => {
    conn = base({ app: { version: "1.0.0", clientId: "c", update } });
    const { container, unmount } = render(<AppUpdateBanner />);
    expect(container.textContent).toBe("");
    unmount();
    conn = base({ mode: "app", app: { version: "1.0.0", clientId: "c", update: null } });
    expect(render(<AppUpdateBanner />).container.textContent).toBe("");
  });

  it("offers the update and stays closed for that version only", () => {
    conn = base({ mode: "app", app: { version: "1.0.0", clientId: "c", update } });
    const { unmount } = render(<AppUpdateBanner />);
    expect(screen.getByRole("status").textContent).toContain("v9.0.0 is available (you have v1.0.0)");
    expect(screen.getByRole("link", { name: "Download" }).getAttribute("href")).toBe(update.url);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("status")).toBeNull();
    expect(localStorage.getItem(DISMISS_KEY)).toBe("9.0.0");
    unmount();
    render(<AppUpdateBanner />);
    expect(screen.queryByRole("status")).toBeNull();
    cleanup();
    conn = base({ mode: "app", app: { version: "1.0.0", clientId: "c", update: { ...update, version: "9.1.0" } } });
    render(<AppUpdateBanner />);
    expect(screen.getByRole("status")).toBeTruthy();
  });

  it("an app older than MIN_APP_VERSION gets a required banner without a close button", () => {
    conn = base({ mode: "app", app: { version: "0.0.1", clientId: "c", update: null } });
    render(<AppUpdateBanner />);
    expect(screen.getByRole("alert").textContent).toContain("needs xrpVibe app");
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
    expect(screen.getByRole("link", { name: "Download" }).getAttribute("href")).toContain("/releases");
  });
});

// -- ConnectionTab ------------------------------------------------------------

describe("ConnectionTab", () => {
  it("disables unsupported transports with a reason (browser mode)", async () => {
    conn = base({ env: env({ webSerial: false, webBluetooth: true }), robots: [robot()] });
    render(<ConnectionTab robotId="bd545c596a4d500a" />);
    const usb = screen.getByRole("button", { name: "USB" }) as HTMLButtonElement;
    expect(usb.disabled).toBe(true);
    // The tooltip is on the wrapper (browsers show none for a disabled button).
    expect(usb.parentElement!.title).toContain("isn't supported");
    expect(usb.className).toContain("pointer-events-none");
    expect((screen.getByRole("button", { name: "Bluetooth" }) as HTMLButtonElement).disabled).toBe(false);
    // No Wi-Fi address known: "Wi-Fi is not set up".
    expect(screen.getByRole("button", { name: "Open robot page" }).parentElement!.title).toBe("Wi-Fi is not set up");
  });

  it("browser mode: a granted transport connects without a chooser, otherwise the chooser opens (#59)", async () => {
    const r = robot({ transports: { bluetooth: { available: true, detail: "XRP-d500a" } } });
    conn = base({ env: env({ webSerial: true, webBluetooth: true }), robots: [r] });
    render(<ConnectionTab robotId="bd545c596a4d500a" />);
    fireEvent.click(screen.getByRole("button", { name: "Bluetooth" }));
    await waitFor(() => expect(conn.connect).toHaveBeenCalledWith(r, { transport: "bluetooth" }));
    expect(conn.browser.searchBluetooth).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "USB" }));
    await waitFor(() => expect(conn.browser.searchUsb).toHaveBeenCalled());
  });

  it("app mode: per-method reasons and click switches the transport", async () => {
    const r = robot({ transports: { usb: { available: true, detail: "COM3" }, wifi: { available: false, detail: "10.0.0.5" } } });
    conn = base({ mode: "app", robots: [r] });
    render(<ConnectionTab robotId="bd545c596a4d500a" />);
    expect(screen.getByRole("button", { name: "Bluetooth" }).parentElement!.title).toBe("Not in Bluetooth range");
    expect(screen.getByRole("button", { name: "Wi-Fi" }).parentElement!.title).toBe("Not reachable over Wi-Fi right now");
    fireEvent.click(screen.getByRole("button", { name: "USB" }));
    await waitFor(() => expect(conn.switchTransport).toHaveBeenCalledWith("bd545c596a4d500a", "usb"));
  });

  it("the browser-mode Wi-Fi button reads 'Open robot page'", () => {
    conn = base({ robots: [robot()] });
    render(<ConnectionTab robotId="bd545c596a4d500a" />);
    expect(screen.getByRole("button", { name: "Open robot page" })).toBeTruthy();
  });

  it("pressing Enter in the name field renames once (setName then refreshInfo)", async () => {
    const { setName } = await import("@/xrp-local/robot-config");
    const session = { info: vi.fn(async () => ({ name: "alice", wifi: { ip: null } })), refreshInfo: vi.fn(async () => ({})) };
    conn = base({ robots: [robot()], sessionFor: () => session });
    render(<ConnectionTab robotId="bd545c596a4d500a" />);
    const input = screen.getByLabelText("Robot name");
    fireEvent.change(input, { target: { value: "bob" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect(session.refreshInfo).toHaveBeenCalledTimes(1));
    expect(setName).toHaveBeenCalledWith(session, "bob");
  });

  it("app mode disables transports the robot does not offer", () => {
    conn = base({ mode: "app", robots: [robot({ transports: { usb: { available: true, detail: "" } } })] });
    render(<ConnectionTab robotId="bd545c596a4d500a" />);
    expect((screen.getByRole("button", { name: "USB" }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole("button", { name: "Wi-Fi" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

// -- WifiSetupDialog ----------------------------------------------------------

describe("WifiSetupDialog", () => {
  const session = {
    info: vi.fn(async () => ({ id: "bd545c596a4d500a", name: "alice", shortId: "d500a" })),
  } as never;

  it("disables Save for an invalid robot name", async () => {
    conn = base();
    render(<WifiSetupDialog session={session} onClose={() => undefined} />);
    fireEvent.change(screen.getByLabelText(/Network name/), { target: { value: "home" } });
    const name = await screen.findByDisplayValue("alice");
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.change(name, { target: { value: "Bad Name!" } });
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the progress view with the current step while setupWifi runs", async () => {
    conn = base();
    let finish: (v: { ip: string }) => void = () => undefined;
    vi.mocked(setupWifi).mockImplementationOnce(async (_s, opts) => {
      opts.onStep?.("joining");
      return new Promise((r) => (finish = r));
    });
    render(<WifiSetupDialog session={session} onClose={() => undefined} />);
    fireEvent.change(screen.getByLabelText(/Network name/), { target: { value: "home" } });
    await screen.findByDisplayValue("alice");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("Setting up Wi-Fi on the robot...");
    expect(status.textContent).toContain("Joining home");
    finish({ ip: "10.0.0.5" });
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(screen.getByText(/10\.0\.0\.5/)).toBeTruthy();
  });

  it("explains a wifi_failed error", async () => {
    conn = base();
    vi.mocked(setupWifi).mockRejectedValueOnce(Object.assign(new Error("x"), { code: "wifi_failed", status: -3 }));
    render(<WifiSetupDialog session={session} onClose={() => undefined} />);
    fireEvent.change(screen.getByLabelText(/Network name/), { target: { value: "home" } });
    await screen.findByDisplayValue("alice");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Wrong password. (status -3)"));
  });

  it("'Not now' remembers the dismissal for that robot", async () => {
    conn = base();
    const onClose = vi.fn();
    render(<WifiSetupDialog session={session} onClose={onClose} />);
    await screen.findByDisplayValue("alice");
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(onClose).toHaveBeenCalled();
    expect(localStorage.getItem("xrpcode.wifiSetupDismissed")).toContain("bd545c596a4d500a");
  });
});
