// Connection components with a mocked `useConnection` (RTL).
import type { RobotSummary } from "@xrpcode/core";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Environment } from "@/connection/environment";

// -- mocks --------------------------------------------------------------------

/** The value returned by the mocked `useConnection`; each test sets it. */
let conn: Record<string, unknown> = {};
vi.mock("@/connection/react", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/connection/react")>();
  // `useLease` calls the real `useConnection` internally, so it is rebuilt on top of the mock.
  const useLease = (robotId: string | null) => {
    const robots = (conn.robots as RobotSummary[]) ?? [];
    const control = (robotId ? robots.find((r) => r.id === robotId)?.control : null) ?? null;
    return {
      control,
      readOnly: control?.state === "read_only",
      takeOver: async () => {
        if (robotId) await (conn.takeOver as (id: string) => Promise<unknown>)(robotId);
      },
    };
  };
  return { ...orig, useConnection: () => conn, useLease };
});
vi.mock("@/xrp-local/wifi", async (importOriginal) => ({
  // Keep the real wifiFailureReason; only the robot calls are mocked.
  ...(await importOriginal<typeof import("@/xrp-local/wifi")>()),
  scanWifi: vi.fn(async () => []),
  setupWifi: vi.fn(),
}));
vi.mock("@/xrp-local/robot-config", async (importOriginal) => ({
  // Keep the real wirelessMode; only the robot calls are mocked.
  ...(await importOriginal<typeof import("@/xrp-local/robot-config")>()),
  setName: vi.fn(),
  readConfig: vi.fn(async () => ({ version: 1, name: null, wifi: null, bluetooth_when_wifi: false })),
  setWifiEnabled: vi.fn(async () => undefined),
}));
vi.mock("@/robot-setup/updates", () => ({ restart: vi.fn() }));
vi.mock("@/robot-setup/RobotSetupCard", () => ({ RobotSetupCard: () => <div data-testid="setup-card" /> }));
vi.mock("@/connection/app-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/connection/app-client")>()),
  launchApp: vi.fn(),
  waitForApp: vi.fn(async () => null),
}));

// "Open over Wi-Fi" opens a real tab; tests only check the panel calls it.
vi.mock("@/connection/open-wifi", () => ({
  ROBOT_PAGE_LOADED: "xrp-robot-page-loaded",
  openRobotPageOverWifi: vi.fn(() => ({ result: new Promise(() => undefined), cancel: vi.fn() })),
}));

import { AppUpdateBanner, DISMISS_KEY } from "@/components/connection/AppUpdateBanner";
import { ConnectionPanel } from "@/components/connection/ConnectionPanel";
import { ConnectionTab } from "@/components/connection/ConnectionTab";
import { ReadOnlyBanner } from "@/components/connection/ReadOnlyBanner";
import { RenameDialog, WifiRecommendDialog } from "@/components/connection/FirstConnectDialogs";
import { WirelessModeCard } from "@/components/connection/WirelessModeCard";
import { OpenWifiDialog } from "@/components/connection/OpenWifiDialog";
import { WifiSetupDialog } from "@/components/connection/WifiSetupDialog";
import { openRobotPageOverWifi } from "@/connection/open-wifi";
import { restart } from "@/robot-setup/updates";
import { readConfig, setName, setWifiEnabled } from "@/xrp-local/robot-config";
import { scanWifi, setupWifi } from "@/xrp-local/wifi";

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
  control: null,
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
  browser: {
    searchUsb: vi.fn(),
    searchBluetooth: vi.fn(),
    openRobotPage: vi.fn(),
    recentRobotPages: () => [],
    forget: vi.fn(),
    rememberWifiRobot: vi.fn(),
    rememberedRobot: vi.fn(() => ({ id: "bd545c596a4d500a", name: "alice", lastIp: "10.0.0.5" })),
  },
  recheckApp: vi.fn(async () => undefined),
  refresh: vi.fn(async () => undefined),
  ...o,
});

const inRouter = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

beforeEach(() => localStorage.clear());
afterEach(cleanup);

// -- ConnectionPanel (#88) ---------------------------------------------------

/** A remembered robot that is not reachable right now. */
const offlineRobot = () =>
  robot({ model: "SparkFun XRP Controller with RP2350", transports: { bluetooth: { available: false, detail: "" } }, lastSeen: Date.now() - 3 * 86400_000, lastTransport: "wifi" });

describe("ConnectionPanel", () => {
  it("shows a USB + Bluetooth robot only in the USB section", () => {
    conn = base({
      robots: [
        robot({
          transports: { usb: { available: true, detail: "USB port 1" }, bluetooth: { available: true, detail: "XRP-d500a" } },
          best: "usb",
        }),
      ],
    });
    inRouter(<ConnectionPanel />);
    const usb = within(screen.getByRole("region", { name: "USB" }));
    expect(usb.getByText("alice")).toBeTruthy();
    expect(usb.getByText(/XRP/)).toBeTruthy();
    expect(usb.getByText("d500a")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Bluetooth" }).textContent).not.toContain("alice");
    expect(within(screen.getByRole("region", { name: "My robots" })).getByText("Robots you connect to will appear here.")).toBeTruthy();
  });

  it("connected card shows Identify with a tooltip describing the LED blink", () => {
    const identify = vi.fn(async () => undefined);
    conn = base({
      robots: [
        robot({
          transports: { usb: { available: true, detail: "USB port 1" } },
          best: "usb",
          connection: { transport: "usb", pinned: false, state: "connected" },
        }),
      ],
      sessionFor: () => ({ identify }),
    });
    inRouter(<ConnectionPanel />);
    const btn = screen.getByRole("button", { name: "Identify" });
    const tipId = btn.getAttribute("aria-describedby");
    expect(tipId).toBeTruthy();
    const tip = document.getElementById(tipId!);
    expect(tip?.getAttribute("role")).toBe("tooltip");
    expect(tip?.textContent).toMatch(/LED/);
  });

  it("browser mode: Search buttons in the headers, empty hints, Wi-Fi section with Search by name", () => {
    conn = base();
    inRouter(<ConnectionPanel />);
    const usb = within(screen.getByRole("region", { name: "USB" }));
    usb.getByRole("button", { name: "Search USB" });
    usb.getByText("Plug in your XRP, then click Search USB.");
    within(screen.getByRole("region", { name: "Bluetooth" })).getByRole("button", { name: "Search Bluetooth" });
    const wifi = within(screen.getByRole("region", { name: "Wi-Fi" }));
    wifi.getByText("Connect your XRP to Wi-Fi, then click Search by name.");
    fireEvent.click(wifi.getByRole("button", { name: "Search by name" }));
    const dialog = within(screen.getByRole("dialog", { name: "Search by name" }));
    const input = dialog.getByLabelText("Robot name or address") as HTMLInputElement;
    // Uppercase letters are lowercased and illegal characters deleted (#133).
    fireEvent.change(input, { target: { value: "My_BOB! 12" } });
    expect(input.value).toBe("mybob12");
    fireEvent.change(input, { target: { value: "BOB" } });
    expect(input.value).toBe("bob");
    fireEvent.click(dialog.getByRole("button", { name: "Open" }));
    expect(openRobotPageOverWifi).toHaveBeenCalledWith(
      { id: null, name: "bob", lastIp: null },
      expect.objectContaining({ onTry: expect.any(Function) }),
    );
    // Nothing remembered: My robots still appears with an empty hint (#130).
    within(screen.getByRole("region", { name: "My robots" })).getByText("Robots you connect to will appear here.");
  });

  it("browser mode: an offline remembered robot is in My robots with Open over Wi-Fi and Forget", () => {
    conn = base({ robots: [offlineRobot()] });
    inRouter(<ConnectionPanel />);
    expect(screen.getByRole("region", { name: "Bluetooth" }).textContent).not.toContain("alice");
    const mine = within(screen.getByRole("region", { name: "My robots" }));
    expect(mine.getByText("alice")).toBeTruthy();
    expect(mine.queryByText(/RP2350/)).toBeNull();
    expect(mine.queryByText("d500a")).toBeNull();
    expect(mine.queryByText(/\boffline\b/)).toBeNull();
    expect(mine.getByText("last connected 3 days ago via Wi-Fi")).toBeTruthy();
    fireEvent.click(mine.getByRole("button", { name: "Forget alice" }));
    expect(conn.browser.forget).toHaveBeenCalledWith("bd545c596a4d500a");

    // Open over Wi-Fi starts the attempt inside the click and shows the dialog.
    fireEvent.click(mine.getByRole("button", { name: "Open over Wi-Fi" }));
    expect(openRobotPageOverWifi).toHaveBeenCalledWith(
      { id: "bd545c596a4d500a", name: "alice", lastIp: "10.0.0.5" },
      expect.objectContaining({ onTry: expect.any(Function) }),
    );
    expect(screen.getByRole("dialog").textContent).toContain("Connecting to alice…");
  });

  it("app mode: Wi-Fi section shown, My robots cards have no actions", () => {
    conn = base({
      mode: "app",
      robots: [robot({ id: "aaaaaaaaaaaaaaaa", shortId: "aaaaa", name: "bob", transports: { wifi: { available: true, detail: "10.0.0.7" } }, best: "wifi" }), offlineRobot()],
    });
    inRouter(<ConnectionPanel />);
    expect(screen.getByRole("region", { name: "Wi-Fi" }).textContent).toContain("bob");
    expect(screen.getByRole("region", { name: "USB" }).textContent).toContain("Plug in your XRP with a USB cable.");
    expect(screen.queryByText("Search USB")).toBeNull();
    const mine = within(screen.getByRole("region", { name: "My robots" }));
    expect(mine.getByText("alice")).toBeTruthy();
    expect(mine.queryAllByRole("button")).toHaveLength(0);
  });

  it("an unidentified USB port that runs a program reads 'XRP on USB' / 'running a program'", () => {
    conn = base({
      robots: [robot({ id: null, shortId: null, name: null, model: null, transports: { usb: { available: true, detail: "USB port 2" } }, best: "usb", running: true })],
    });
    inRouter(<ConnectionPanel />);
    const usb = within(screen.getByRole("region", { name: "USB" }));
    expect(usb.getByText("XRP on USB")).toBeTruthy();
    expect(usb.getByText("running a program")).toBeTruthy();
  });

  it("an unidentified USB port being probed shows 'checking robot…' with a pulsing dot (#103)", () => {
    conn = base({
      robots: [robot({ id: null, shortId: null, name: null, model: null, transports: { usb: { available: true, detail: "USB port 2" } }, best: "usb", checking: true })],
    });
    inRouter(<ConnectionPanel />);
    const usb = within(screen.getByRole("region", { name: "USB" }));
    const label = usb.getByText("checking robot…");
    expect(label.querySelector(".animate-pulse")).toBeTruthy();
  });

  it("an unidentified USB port held elsewhere shows 'in use' and maps port_busy on click (#102)", async () => {
    const { RobotError } = await import("@xrpcode/core");
    conn = base({
      robots: [robot({ id: null, shortId: null, name: null, model: null, transports: { usb: { available: true, detail: "USB port 2" } }, best: "usb", portBusy: true })],
      connect: vi.fn(async () => {
        throw new RobotError("port_busy", "This USB port is in use by another tab or program. Close it, or unplug and replug the robot, then try again.");
      }),
    });
    inRouter(<ConnectionPanel />);
    const usb = within(screen.getByRole("region", { name: "USB" }));
    expect(usb.getByText("in use by another tab or program")).toBeTruthy();
    fireEvent.click(usb.getByRole("button", { name: /XRP on USB/ }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("in use by another tab or program"));
  });

  it("mobile browser mode: desktop layout without USB (Bluetooth, Wi-Fi with Search by name, My robots)", () => {
    conn = base({
      env: env({ os: "ios", mobile: true, webSerial: false, webBluetooth: false, appSupported: false }),
      robots: [offlineRobot()],
    });
    inRouter(<ConnectionPanel />);
    expect(screen.queryByRole("region", { name: "USB" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Open a robot by address" })).toBeNull();
    const bt = within(screen.getByRole("region", { name: "Bluetooth" }));
    expect(bt.getByRole("button", { name: "Search Bluetooth" })).toBeDisabled();
    within(screen.getByRole("region", { name: "Wi-Fi" })).getByRole("button", { name: "Search by name" });
    within(screen.getByRole("region", { name: "My robots" })).getByText("alice");
  });

  it("mobile browser mode: shows empty My robots section and remembers Wi-Fi-opened robots (#130)", async () => {
    vi.mocked(openRobotPageOverWifi).mockReturnValueOnce({
      result: Promise.resolve({ ok: true, url: "http://10.0.0.42/", id: "bd545c596a4d500a", name: "alice", model: "XRP" }),
      cancel: vi.fn(),
    });
    conn = base({
      env: env({ os: "ios", mobile: true, webSerial: false, webBluetooth: false, appSupported: false }),
      robots: [],
    });
    inRouter(<ConnectionPanel />);
    const mine = within(screen.getByRole("region", { name: "My robots" }));
    expect(mine.getByText("Robots you connect to will appear here.")).toBeTruthy();

    fireEvent.click(within(screen.getByRole("region", { name: "Wi-Fi" })).getByRole("button", { name: "Search by name" }));
    const dialog = within(screen.getByRole("dialog", { name: "Search by name" }));
    fireEvent.change(dialog.getByLabelText("Robot name or address"), { target: { value: "ALICE" } });
    fireEvent.click(dialog.getByRole("button", { name: "Open" }));
    await waitFor(() =>
      expect(conn.browser.rememberWifiRobot).toHaveBeenCalledWith({
        id: "bd545c596a4d500a",
        name: "alice",
        model: "XRP",
        lastIp: "10.0.0.42",
      }),
    );
  });
});

// -- OpenWifiDialog (#88) ----------------------------------------------------

describe("OpenWifiDialog", () => {
  it("shows the pending text and the URL being tried", () => {
    const handle = { result: new Promise<never>(() => undefined), cancel: vi.fn() };
    render(<OpenWifiDialog name="alice" handle={handle} trying="http://10.0.0.5/" onRetry={vi.fn()} onClose={vi.fn()} />);
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Connecting to alice…");
    expect(status.textContent).toContain("http://10.0.0.5/");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("explains a timeout, and Close calls cancel then onClose", async () => {
    const tried = ["http://10.0.0.5/", "http://alice.local/"];
    const handle = { result: Promise.resolve({ ok: false as const, reason: "timeout" as const, tried }), cancel: vi.fn() };
    const onClose = vi.fn();
    const onRetry = vi.fn();
    render(<OpenWifiDialog name="alice" handle={handle} trying={tried[1]} onRetry={onRetry} onClose={onClose} />);
    const alert = await screen.findByRole("alert");
    expect(screen.getByRole("dialog", { name: "Couldn't reach alice" })).toBeTruthy();
    expect(alert.textContent).toContain("Tried: http://10.0.0.5/, http://alice.local/.");
    expect(alert.textContent).toContain("The network blocks local names (.local)");
    expect(alert.textContent).toContain("Wi-Fi setup was never done on this robot.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(handle.cancel).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("explains a blocked pop-up and another robot at the address", async () => {
    const blocked = { result: Promise.resolve({ ok: false as const, reason: "popup_blocked" as const, tried: [] }), cancel: vi.fn() };
    const { unmount } = render(<OpenWifiDialog name="alice" handle={blocked} trying={null} onRetry={vi.fn()} onClose={vi.fn()} />);
    expect((await screen.findByRole("alert")).textContent).toContain("Allow pop-ups for this site");
    unmount();
    const other = {
      result: Promise.resolve({ ok: false as const, reason: "other_robot" as const, tried: ["http://10.0.0.5/"], otherName: "bob" }),
      cancel: vi.fn(),
    };
    render(<OpenWifiDialog name="alice" handle={other} trying={null} onRetry={vi.fn()} onClose={vi.fn()} />);
    expect((await screen.findByRole("alert")).textContent).toContain("another robot (bob). alice's address has changed");
  });

  it("closes itself 1.5 s after the page opened", async () => {
    const handle = { result: Promise.resolve({ ok: true as const, url: "http://10.0.0.5/" }), cancel: vi.fn() };
    const onClose = vi.fn();
    render(<OpenWifiDialog name="alice" handle={handle} trying={null} onRetry={vi.fn()} onClose={onClose} />);
    expect((await screen.findByRole("status")).textContent).toContain("Opened alice in a new tab.");
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() => expect(onClose).toHaveBeenCalled(), { timeout: 2500 });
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
    expect(screen.getByRole("alert").textContent).toContain("needs XRPVibe app");
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
    expect(screen.getByRole("link", { name: "Download" }).getAttribute("href")).toContain("/releases");
  });
});

// -- ReadOnlyBanner and read-only ConnectionTab (#131) ---------------------------

describe("ReadOnlyBanner (#131)", () => {
  it("shows nothing for a controller", () => {
    conn = base({ robots: [robot({ control: { state: "controller", holder: null, reason: null } })] });
    const { container } = render(<ReadOnlyBanner robotId="bd545c596a4d500a" />);
    expect(container.textContent).toBe("");
  });

  it("busy over Wi-Fi: explains who holds it and Take over calls takeOver", async () => {
    const takeOver = vi.fn(async () => ({ state: "controller", holder: null, reason: null }));
    conn = base({ robots: [robot({ control: { state: "read_only", holder: "wifi", reason: "busy" } })], takeOver });
    render(<ReadOnlyBanner robotId="bd545c596a4d500a" />);
    expect(screen.getByText(/controlled by another device over Wi-Fi/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Take over" }));
    await waitFor(() => expect(takeOver).toHaveBeenCalledWith("bd545c596a4d500a"));
  });

  it("running: says the program's starter is unknown; a failed take over shows the error inline", async () => {
    const takeOver = vi.fn(async () => {
      throw new Error("nope");
    });
    conn = base({ robots: [robot({ control: { state: "read_only", holder: null, reason: "running" } })], takeOver });
    render(<ReadOnlyBanner robotId="bd545c596a4d500a" />);
    expect(screen.getByText(/a program is running/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Take over" }));
    expect((await screen.findByRole("alert")).textContent).toBe("nope");
  });
});

describe("ConnectionTab read only (#131)", () => {
  it("greys out and disables Rename, transports and the cards while Disconnect stays enabled", () => {
    const session = { info: vi.fn(async () => ({ id: "bd545c596a4d500a", name: "alice", wifi: { ip: null } })), refreshInfo: vi.fn() };
    const r = robot({
      transports: { usb: { available: true, detail: "COM3" } },
      connection: { transport: "usb", pinned: false, state: "connected" },
      control: { state: "read_only", holder: "wifi", reason: "busy" },
    });
    conn = base({ robots: [r], sessionFor: () => session });
    inRouter(<ConnectionTab robotId="bd545c596a4d500a" />);
    expect((screen.getByLabelText("Robot name") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Rename" }) as HTMLButtonElement).disabled).toBe(true);
    for (const name of ["USB", "Wi-Fi", "Bluetooth"]) {
      expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
    }
    expect(screen.getByTestId("setup-card").parentElement!.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByTestId("setup-card").parentElement!.className).toContain("pointer-events-none");
    expect((screen.getByRole("button", { name: "Disconnect" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

// -- ConnectionTab ------------------------------------------------------------

describe("ConnectionTab", () => {
  it("disables unsupported transports with a reason (browser mode)", async () => {
    conn = base({ env: env({ webSerial: false, webBluetooth: true }), robots: [robot()] });
    inRouter(<ConnectionTab robotId="bd545c596a4d500a" />);
    const usb = screen.getByRole("button", { name: "USB" }) as HTMLButtonElement;
    expect(usb.disabled).toBe(true);
    // The tooltip is on the wrapper (browsers show none for a disabled button).
    expect(usb.parentElement!.title).toContain("isn't supported");
    expect(usb.className).toContain("pointer-events-none");
    expect((screen.getByRole("button", { name: "Bluetooth" }) as HTMLButtonElement).disabled).toBe(false);
    // No Wi-Fi address known: "Wi-Fi is not set up".
    expect(screen.getByRole("button", { name: "Wi-Fi" }).parentElement!.title).toBe("Wi-Fi is not set up");
  });

  it("browser mode: a granted transport connects without a chooser, otherwise the chooser opens (#59)", async () => {
    const r = robot({ transports: { bluetooth: { available: true, detail: "XRP-d500a" } } });
    conn = base({ env: env({ webSerial: true, webBluetooth: true }), robots: [r] });
    inRouter(<ConnectionTab robotId="bd545c596a4d500a" />);
    fireEvent.click(screen.getByRole("button", { name: "Bluetooth" }));
    await waitFor(() => expect(conn.connect).toHaveBeenCalledWith(r, { transport: "bluetooth" }));
    expect(conn.browser.searchBluetooth).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "USB" }));
    await waitFor(() => expect(conn.browser.searchUsb).toHaveBeenCalled());
  });

  it("app mode: per-method reasons and click switches the transport", async () => {
    const r = robot({ transports: { usb: { available: true, detail: "COM3" }, wifi: { available: false, detail: "10.0.0.5" } } });
    conn = base({ mode: "app", robots: [r] });
    inRouter(<ConnectionTab robotId="bd545c596a4d500a" />);
    expect(screen.getByRole("button", { name: "Bluetooth" }).parentElement!.title).toBe("Not in Bluetooth range");
    expect(screen.getByRole("button", { name: "Wi-Fi" }).parentElement!.title).toBe("Not reachable over Wi-Fi right now");
    fireEvent.click(screen.getByRole("button", { name: "USB" }));
    await waitFor(() => expect(conn.switchTransport).toHaveBeenCalledWith("bd545c596a4d500a", "usb"));
  });

  it("the browser-mode Wi-Fi button reads 'Wi-Fi' with the open-page hint", () => {
    conn = base({ robots: [robot()] });
    inRouter(<ConnectionTab robotId="bd545c596a4d500a" />);
    expect(screen.getByRole("button", { name: "Wi-Fi" })).toBeTruthy();
  });

  it("shows the name rules warning below the rename box when the typed name is invalid (#83)", () => {
    const session = { info: vi.fn(async () => ({ name: "alice", wifi: { ip: null } })), refreshInfo: vi.fn(async () => ({})) };
    conn = base({ robots: [robot()], sessionFor: () => session });
    inRouter(<ConnectionTab robotId="bd545c596a4d500a" />);
    const input = screen.getByLabelText("Robot name");
    const renameBtn = screen.getByRole("button", { name: "Rename" }) as HTMLButtonElement;
    expect(screen.queryByText(/1-24 characters/)).toBeNull();
    expect(renameBtn.disabled).toBe(true);

    fireEvent.change(input, { target: { value: "My Bot" } });
    expect(screen.getByText("1-24 characters: a-z, 0-9 and -, starting and ending with a letter or digit.")).toBeTruthy();
    expect(renameBtn.disabled).toBe(true);

    fireEvent.change(input, { target: { value: "my-bot" } });
    expect(screen.queryByText(/1-24 characters/)).toBeNull();
    expect(renameBtn.disabled).toBe(false);
  });

  it("pressing Enter in the name field renames once (setName then refreshInfo)", async () => {
    const { setName } = await import("@/xrp-local/robot-config");
    const session = { info: vi.fn(async () => ({ name: "alice", wifi: { ip: null } })), refreshInfo: vi.fn(async () => ({})) };
    conn = base({ robots: [robot()], sessionFor: () => session });
    inRouter(<ConnectionTab robotId="bd545c596a4d500a" />);
    const input = screen.getByLabelText("Robot name");
    fireEvent.change(input, { target: { value: "bob" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect(session.refreshInfo).toHaveBeenCalledTimes(1));
    expect(setName).toHaveBeenCalledWith(session, "bob");
  });

  it("app mode disables transports the robot does not offer", () => {
    conn = base({ mode: "app", robots: [robot({ transports: { usb: { available: true, detail: "" } } })] });
    inRouter(<ConnectionTab robotId="bd545c596a4d500a" />);
    expect((screen.getByRole("button", { name: "USB" }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole("button", { name: "Wi-Fi" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Disconnect" })).toBeNull();
  });

  it("shows Disconnect when connected and calls disconnect(robotId) (#139)", async () => {
    const r = robot({ connection: { transport: "wifi", pinned: false, state: "connected" } });
    conn = base({ robots: [r] });
    inRouter(<ConnectionTab robotId="bd545c596a4d500a" />);
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(conn.disconnect).toHaveBeenCalledWith("bd545c596a4d500a"));
  });

  describe("#120/#139: Connected over card", () => {
    const sess = () => ({ info: vi.fn(async () => ({ name: "alice", wifi: { ip: null } })), refreshInfo: vi.fn() });
    const wifiCfgRead = { version: 1, name: null, wifi: { ssid: "Lab", password: "" }, bluetooth_when_wifi: false };

    it("Disconnect sits in the header row; the current transport is pressed; 'Not connected' otherwise", () => {
      const r = robot({ connection: { transport: "usb", pinned: false, state: "connected" } });
      conn = base({ robots: [r], sessionFor: () => sess() });
      inRouter(<ConnectionTab robotId="bd545c596a4d500a" />);
      const disconnect = screen.getByRole("button", { name: "Disconnect" });
      const heading = screen.getByRole("heading", { name: "Connected over" });
      expect(heading.parentElement!.contains(disconnect)).toBe(true);
      expect(screen.getByRole("button", { name: "USB" }).getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByRole("button", { name: "Bluetooth" }).getAttribute("aria-pressed")).toBe("false");
      expect(screen.getByRole("button", { name: "USB" }).className).toContain("btn-primary");
      expect(screen.getByRole("button", { name: "Bluetooth" }).className).not.toContain("btn-primary");
      expect(screen.getByRole("button", { name: "USB" }).parentElement!.title).toBe("Connected over USB");
      cleanup();
      conn = base({ robots: [robot()] });
      inRouter(<ConnectionTab robotId="bd545c596a4d500a" />);
      expect(screen.getByText("Not connected")).toBeTruthy();
    });

    it("greys out Bluetooth when the robot is on Wi-Fi, and Wi-Fi when it is not set up", async () => {
      const r = robot({ connection: { transport: "usb", pinned: false, state: "connected" } });
      // One stable session object: a new one per render would re-trigger the config read.
      const stable = sess();
      conn = base({ robots: [r], sessionFor: () => stable });
      vi.mocked(readConfig).mockResolvedValueOnce(wifiCfgRead as never);
      inRouter(<ConnectionTab robotId="bd545c596a4d500a" />);
      await waitFor(() => expect(screen.getByRole("button", { name: "Bluetooth" }).parentElement!.title).toBe("Bluetooth is off while the robot is on Wi-Fi"));
      expect((screen.getByRole("button", { name: "Bluetooth" }) as HTMLButtonElement).disabled).toBe(true);
      cleanup();
      // Default mocked config: no network, Bluetooth mode.
      const stable2 = sess();
      conn = base({ robots: [r], sessionFor: () => stable2 });
      inRouter(<ConnectionTab robotId="bd545c596a4d500a" />);
      await waitFor(() => expect(screen.getByRole("button", { name: "Wi-Fi" }).parentElement!.title).toBe("Wi-Fi is not set up"));
    });

    it("app mode: USB is enabled without a cable; a rejected switch opens the modal and Try again repeats it", async () => {
      const switchTransport = vi.fn().mockRejectedValue(new Error("No cable"));
      conn = base({ mode: "app", robots: [robot()], switchTransport });
      inRouter(<ConnectionTab robotId="bd545c596a4d500a" />);
      const usb = screen.getByRole("button", { name: "USB" }) as HTMLButtonElement;
      expect(usb.disabled).toBe(false);
      fireEvent.click(usb);
      const dialog = await screen.findByRole("dialog", { name: "Couldn't connect over USB" });
      expect(within(dialog).getByText("No cable")).toBeTruthy();
      fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
      await waitFor(() => expect(switchTransport).toHaveBeenCalledTimes(2));
      fireEvent.click(await screen.findByRole("button", { name: "Close" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    });

    it("browser mode: a rejected searchUsb opens the modal, a cancelled chooser does not", async () => {
      const searchUsb = vi.fn().mockRejectedValueOnce(Object.assign(new Error("cancelled"), { code: "cancelled" })).mockRejectedValueOnce(new Error("Port busy"));
      conn = base({ robots: [robot()], browser: { ...base().browser, searchUsb } });
      inRouter(<ConnectionTab robotId="bd545c596a4d500a" />);
      fireEvent.click(screen.getByRole("button", { name: "USB" }));
      await waitFor(() => expect(searchUsb).toHaveBeenCalledTimes(1));
      expect(screen.queryByRole("dialog")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "USB" }));
      await screen.findByRole("dialog", { name: "Couldn't connect over USB" });
    });
  });
});

// -- WifiSetupDialog ----------------------------------------------------------

describe("WifiSetupDialog", () => {
  const session = {
    info: vi.fn(async () => ({ id: "bd545c596a4d500a", name: "alice", shortId: "d500a" })),
  } as never;

  it("has no name field, shows the Bluetooth warning and calls setupWifi without a name", async () => {
    conn = base();
    vi.mocked(setupWifi).mockResolvedValueOnce({ ip: "10.0.0.5" });
    render(<WifiSetupDialog session={session} onClose={() => undefined} />);
    expect(screen.queryByLabelText("Robot name")).toBeNull();
    expect(screen.getByRole("note").textContent).toContain("its Bluetooth is turned off");
    fireEvent.change(screen.getByLabelText(/Network name/), { target: { value: "home" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(/10\.0\.0\.5/);
    expect(vi.mocked(setupWifi).mock.calls.at(-1)![1]).not.toHaveProperty("name");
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
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Wrong password. (status -3)"));
  });

  describe("saved networks (#158)", () => {
    const seed = () =>
      localStorage.setItem("xrpcode.wifi.networks", JSON.stringify([{ ssid: "home", password: "pw1", lastUsed: 1 }]));

    it("lists a remembered network as in range; clicking fills SSID and password; Save remembers it", async () => {
      conn = base();
      seed();
      vi.mocked(scanWifi).mockResolvedValueOnce([{ ssid: "home", rssi: -50, open: false }]);
      vi.mocked(setupWifi).mockResolvedValueOnce({ ip: "10.0.0.5" });
      render(<WifiSetupDialog session={session} onClose={() => undefined} />);
      expect(screen.getByText("Saved on this browser")).toBeTruthy();
      await screen.findByText("in range");
      fireEvent.click(screen.getAllByRole("button", { name: /^home/ })[0]); // the saved row comes first
      expect((screen.getByLabelText(/Network name/) as HTMLInputElement).value).toBe("home");
      expect((screen.getByLabelText(/^Password/) as HTMLInputElement).value).toBe("pw1");
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await screen.findByText(/10\.0\.0\.5/);
      expect(JSON.parse(localStorage.getItem("xrpcode.wifi.networks")!)[0].lastUsed).toBeGreaterThan(1);
    });

    it("an unticked checkbox remembers nothing", async () => {
      conn = base();
      vi.mocked(setupWifi).mockResolvedValueOnce({ ip: "10.0.0.5" });
      render(<WifiSetupDialog session={session} onClose={() => undefined} />);
      fireEvent.click(screen.getByLabelText(/Remember this network/));
      fireEvent.change(screen.getByLabelText(/Network name/), { target: { value: "cafe" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await screen.findByText(/10\.0\.0\.5/);
      expect(localStorage.getItem("xrpcode.wifi.networks")).toBeNull();
      expect(localStorage.getItem("xrpcode.wifi.remember")).toBe("0");
    });

    it("a failed setupWifi remembers nothing", async () => {
      conn = base();
      vi.mocked(setupWifi).mockRejectedValueOnce(Object.assign(new Error("x"), { code: "wifi_failed", status: -3 }));
      render(<WifiSetupDialog session={session} onClose={() => undefined} />);
      fireEvent.change(screen.getByLabelText(/Network name/), { target: { value: "cafe" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await screen.findByRole("alert");
      expect(localStorage.getItem("xrpcode.wifi.networks")).toBeNull();
    });

    it("Forget removes the row and the entry", () => {
      conn = base();
      seed();
      render(<WifiSetupDialog session={session} onClose={() => undefined} />);
      fireEvent.click(screen.getByRole("button", { name: "Forget home" }));
      expect(screen.queryByText("Saved on this browser")).toBeNull();
      expect(JSON.parse(localStorage.getItem("xrpcode.wifi.networks")!)).toEqual([]);
    });
  });

  it("'Not now' remembers the dismissal for that robot", async () => {
    conn = base();
    const onClose = vi.fn();
    render(<WifiSetupDialog session={session} onClose={onClose} />);
    await waitFor(() => expect(session.info).toHaveBeenCalled());
    await Promise.resolve();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(onClose).toHaveBeenCalled();
    expect(localStorage.getItem("xrpcode.wifiSetupDismissed")).toContain("bd545c596a4d500a");
  });
});

// -- ConnectionTab layout and ?setup=wifi (issue #89) ---------------------------

describe("ConnectionTab (issue #89)", () => {
  const session = { info: vi.fn(async () => ({ id: "bd545c596a4d500a", name: "alice", wifi: { ip: null } })), refreshInfo: vi.fn() };

  it("puts the Robot name card before Connection and has no Set up Wi-Fi button", () => {
    conn = base({ robots: [robot()], sessionFor: () => session });
    inRouter(<ConnectionTab robotId="bd545c596a4d500a" />);
    const nameInput = screen.getByLabelText("Robot name");
    const connected = screen.getByText(/Connected over/);
    expect(nameInput.compareDocumentPosition(connected) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Set up Wi-Fi" })).toBeNull();
  });

  it("?setup=wifi opens the Wi-Fi setup once and clears the parameter", async () => {
    conn = base({ robots: [robot()], sessionFor: () => session });
    const Search = () => <div data-testid="search">{useLocation().search}</div>;
    render(
      <MemoryRouter initialEntries={["/x/connection?setup=wifi"]}>
        <ConnectionTab robotId="bd545c596a4d500a" />
        <Search />
      </MemoryRouter>,
    );
    await screen.findByRole("dialog", { name: "Set up Wi-Fi" });
    expect(screen.getByTestId("search").textContent).toBe("");
  });
});

// -- WirelessModeCard (issue #89) ----------------------------------------------

describe("WirelessModeCard", () => {
  const session = {} as never;
  const wifiCfg = (enabled?: boolean) => ({
    version: 1,
    name: null,
    wifi: { ssid: "Lab", password: "", ...(enabled === undefined ? {} : { enabled }) },
    bluetooth_when_wifi: false,
  });
  const card = (o: { link?: "usb" | "wifi" | "bluetooth" | null; running?: boolean; onSetupWifi?: () => void; onConfig?: (s: unknown) => void } = {}) =>
    render(
      <WirelessModeCard
        robotId="r1"
        session={session}
        transportKind={o.link ?? "usb"}
        running={o.running ?? false}
        onSetupWifi={o.onSetupWifi ?? (() => undefined)}
        onConfig={o.onConfig}
      />,
    );
  const radio = (name: string) => screen.getByRole("radio", { name }) as HTMLButtonElement;

  beforeEach(() => {
    conn = base();
    vi.mocked(setWifiEnabled).mockClear();
    vi.mocked(restart).mockClear();
    vi.mocked(readConfig).mockClear();
  });

  it("an enabled network selects Wi-Fi and says Bluetooth is off", async () => {
    vi.mocked(readConfig).mockResolvedValueOnce(wifiCfg() as never);
    card();
    await screen.findByText("Wi-Fi: Lab. Bluetooth: off while on Wi-Fi");
    expect(radio("Wi-Fi").getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("Connected over USB")).toBeTruthy();
  });

  it("no network selects Bluetooth", async () => {
    card();
    await screen.findByText("Bluetooth: on");
    expect(radio("Bluetooth").getAttribute("aria-checked")).toBe("true");
  });

  it("Bluetooth over a Wi-Fi link warns, closes modal, disables Wi-Fi and restarts without reading config on dead link (#118)", async () => {
    vi.mocked(readConfig).mockResolvedValueOnce(wifiCfg() as never);
    card({ link: "wifi" });
    await screen.findByText(/Bluetooth: off/);
    const initialReads = vi.mocked(readConfig).mock.calls.length;
    fireEvent.click(radio("Bluetooth"));
    expect(screen.getByRole("dialog", { name: "Turn off Wi-Fi?" })).toBeTruthy();
    expect(screen.getByText(/This connection will drop/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Turn off Wi-Fi" }));
    await waitFor(() => expect(restart).toHaveBeenCalled());
    expect(setWifiEnabled).toHaveBeenCalledWith(session, false);
    expect(screen.queryByRole("dialog", { name: "Turn off Wi-Fi?" })).toBeNull();
    expect(vi.mocked(readConfig).mock.calls.length).toBe(initialReads);
  });

  it("Wi-Fi with a saved disabled network enables it and restarts", async () => {
    vi.mocked(readConfig).mockResolvedValueOnce(wifiCfg(false) as never);
    card();
    await screen.findByText(/Wi-Fi off \(saved network: Lab\)/);
    fireEvent.click(radio("Wi-Fi"));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(restart).toHaveBeenCalled());
    expect(setWifiEnabled).toHaveBeenCalledWith(session, true);
  });

  it("Wi-Fi without a saved network reads 'Wi-Fi (not set up)' and clicking it calls onSetupWifi (#120)", async () => {
    const onSetupWifi = vi.fn();
    card({ onSetupWifi });
    await screen.findByText("Bluetooth: on");
    fireEvent.click(radio("Wi-Fi (not set up)"));
    expect(onSetupWifi).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(setWifiEnabled).not.toHaveBeenCalled();
  });

  it("reports the read WirelessState through onConfig (#120)", async () => {
    const onConfig = vi.fn();
    vi.mocked(readConfig).mockResolvedValueOnce(wifiCfg() as never);
    card({ onConfig });
    await waitFor(() => expect(onConfig).toHaveBeenCalledWith({ mode: "wifi", bluetoothWhenWifi: false, wifiSaved: true }));
  });

  it("onConfig(null) while a program runs (#120)", () => {
    const onConfig = vi.fn();
    card({ running: true, onConfig });
    expect(onConfig).toHaveBeenCalledWith(null);
  });

  it("Wi-Fi over USB reconnects over USB with a 45 s timeout and re-reads the config (#119)", async () => {
    vi.mocked(readConfig).mockResolvedValueOnce(wifiCfg(false) as never);
    const reconnect = vi.fn(async () => ({}));
    conn = base({ reconnect });
    vi.mocked(restart).mockImplementationOnce((async (_s: unknown, after: () => Promise<void>) => after()) as never);
    card({ link: "usb" });
    await screen.findByText(/Wi-Fi off \(saved network: Lab\)/);
    const reads = vi.mocked(readConfig).mock.calls.length;
    fireEvent.click(radio("Wi-Fi"));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(reconnect).toHaveBeenCalledWith("r1", 45000, { transport: "usb" }));
    await waitFor(() => expect(vi.mocked(readConfig).mock.calls.length).toBe(reads + 1));
  });

  it("Wi-Fi over Bluetooth drops the link and does not reconnect (#119)", async () => {
    vi.mocked(readConfig).mockResolvedValueOnce(wifiCfg(false) as never);
    const reconnect = vi.fn();
    conn = base({ reconnect });
    vi.mocked(restart).mockImplementationOnce((async (_s: unknown, after: () => Promise<void>) => after()) as never);
    card({ link: "bluetooth" });
    await screen.findByText(/Wi-Fi off/);
    fireEvent.click(radio("Wi-Fi"));
    expect(screen.getByText(/Bluetooth connection will drop/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(restart).toHaveBeenCalled());
    expect(reconnect).not.toHaveBeenCalled();
  });

  it("a failed reconnect shows 'did not come back over USB' and Reconnect retries (#119)", async () => {
    vi.mocked(readConfig).mockResolvedValueOnce(wifiCfg(false) as never);
    const reconnect = vi.fn().mockRejectedValueOnce(new Error("timeout")).mockResolvedValueOnce({});
    conn = base({ reconnect });
    vi.mocked(restart).mockImplementationOnce((async (_s: unknown, after: () => Promise<void>) => after()) as never);
    card({ link: "usb" });
    await screen.findByText(/Wi-Fi off/);
    fireEvent.click(radio("Wi-Fi"));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText("The robot did not come back over USB. Check it is plugged in and on, then click Reconnect.");
    fireEvent.click(screen.getByRole("button", { name: "Reconnect" }));
    await waitFor(() => expect(reconnect).toHaveBeenLastCalledWith("r1", 45000, { transport: "usb" }));
    await waitFor(() => expect(screen.queryByText(/did not come back/)).toBeNull());
  });

  it("while a program runs the control is disabled and the config is not read", () => {
    card({ running: true });
    expect(radio("Bluetooth").disabled).toBe(true);
    expect(radio("Wi-Fi").disabled).toBe(true);
    expect(readConfig).not.toHaveBeenCalled();
  });
});

// -- First-connection prompts (issue #89) --------------------------------------

describe("RenameDialog / WifiRecommendDialog", () => {
  it("RenameDialog saves a valid name (setName then refreshInfo) and skips otherwise", async () => {
    const session = { info: vi.fn(async () => ({ name: "xrp-d500a" })), refreshInfo: vi.fn(async () => ({})) } as never;
    const onDone = vi.fn();
    render(<RenameDialog session={session} onDone={onDone} />);
    const input = await screen.findByDisplayValue("xrp-d500a");
    fireEvent.change(input, { target: { value: "Bad Name" } });
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: "bob" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(true));
    expect(setName).toHaveBeenCalledWith(session, "bob");
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(onDone).toHaveBeenLastCalledWith(false);
  });

  it("WifiRecommendDialog offers Not now and Connect with Wi-Fi", () => {
    const onConnectWifi = vi.fn();
    const onNotNow = vi.fn();
    render(<WifiRecommendDialog name="alice" onConnectWifi={onConnectWifi} onNotNow={onNotNow} />);
    expect(screen.getByText(/alice can be reached without a cable/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Connect with Wi-Fi" }));
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(onConnectWifi).toHaveBeenCalled();
    expect(onNotNow).toHaveBeenCalled();
  });
});

describe("ConnectionPanel first connection (issue #89)", () => {
  /** A USB-connected robot with the default name and no Wi-Fi; returns what the panel navigated to. */
  const setupPanel = (name = "xrp-d500a") => {
    const session = {
      info: vi.fn(async () => ({ id: "bd545c596a4d500a", shortId: "d500a", name, service: null, wifi: { configured: false } })),
      refreshInfo: vi.fn(async () => ({})),
    };
    conn = base({
      robots: [robot({ name, transports: { usb: { available: true, detail: "COM3" } }, best: "usb" })],
      connect: vi.fn(async () => session),
    });
    const Where = () => <div data-testid="where">{useLocation().pathname + useLocation().search}</div>;
    render(
      <MemoryRouter initialEntries={["/"]}>
        <ConnectionPanel />
        <Where />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: new RegExp(name) }));
    return session;
  };

  it("default name: Rename first, then the Wi-Fi recommendation; Connect with Wi-Fi opens the setup", async () => {
    setupPanel();
    await screen.findByRole("dialog", { name: "Name your robot" });
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    await screen.findByRole("dialog", { name: "Connection with Wi-Fi is recommended" });
    fireEvent.click(screen.getByRole("button", { name: "Connect with Wi-Fi" }));
    await waitFor(() => expect(screen.getByTestId("where").textContent).toMatch(/\/xrp-d500a-d500a\/connection\?setup=wifi$/));
    expect(JSON.parse(localStorage.getItem("xrpcode.namePrompted")!)).toContain("bd545c596a4d500a");
  });

  it("Not now dismisses the recommendation and opens the robot page; a custom name skips the rename", async () => {
    setupPanel("alice");
    await screen.findByRole("dialog", { name: "Connection with Wi-Fi is recommended" });
    expect(screen.queryByRole("dialog", { name: "Name your robot" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    await waitFor(() => expect(screen.getByTestId("where").textContent).toMatch(/\/alice-d500a$/));
    expect(localStorage.getItem("xrpcode.wifiSetupDismissed")).toContain("bd545c596a4d500a");
  });

  it("a robot already asked for a name is not asked again", async () => {
    localStorage.setItem("xrpcode.namePrompted", JSON.stringify(["bd545c596a4d500a"]));
    setupPanel();
    await screen.findByRole("dialog", { name: "Connection with Wi-Fi is recommended" });
    expect(screen.queryByRole("dialog", { name: "Name your robot" })).toBeNull();
  });
});
