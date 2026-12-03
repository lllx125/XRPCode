import { act, render, screen } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { createRoutesStub, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

import RobotShell from "../../../web/src/app/routes/robot";
import { useCurrentRobot } from "../../../web/src/site/RobotContext";
import { useImmersive } from "../../../web/src/site/immersive";
import { PHONE_LANDSCAPE_QUERY, PHONE_QUERY } from "../../../web/src/site/routes";
import { ThemeProvider } from "../../../web/src/site/theme";
import { useConnection, useRobot } from "./mock-modules";

// A tiny store so a test can change what `useRobot` returns and re-render the shell.
let value: any;
const listeners = new Set<() => void>();
const setRobot = (v: any) => {
  value = v;
  listeners.forEach((l) => l());
};
const summary = (name: string) => ({ id: "id1", shortId: "0c85e", name, model: "XRP", transports: {}, best: null, connection: null, running: false, lastSeen: 1 });

beforeEach(() => {
  setRobot({ robots: [], robot: null, session: null, state: "disconnected" });
  useRobot.mockImplementation(() =>
    useSyncExternalStore((cb) => (listeners.add(cb), () => listeners.delete(cb)), () => value),
  );
  useConnection.mockReturnValue({ mode: "browser", robots: [], connect: vi.fn() });
});

function Page() {
  const robot = useCurrentRobot();
  const loc = useLocation();
  return (
    <div>
      PAGE slug={robot.slug} id={String(robot.robotId)} at={loc.pathname}
    </div>
  );
}

/** Control stand-in: shows the immersive flag and offers "Show navigation". */
function ControlPage() {
  const { immersive, showNavigation } = useImmersive();
  return (
    <div>
      IMMERSIVE={String(immersive)}
      <button onClick={showNavigation}>show nav</button>
    </div>
  );
}

function renderAt(path: string) {
  const Stub = createRoutesStub([
    { path: "/robot/:slug", Component: RobotShell, children: [{ path: "code", Component: Page }, { path: "twin", Component: Page }, { path: "control", Component: ControlPage }] },
  ]);
  return render(
    <ThemeProvider>
      <Stub initialEntries={[path]} />
    </ThemeProvider>,
  );
}

describe("robot shell", () => {
  it("one match: renders the top bar and the subpage with the robot in context", async () => {
    setRobot({ robots: [summary("alice")], robot: summary("alice"), session: null, state: "connected" });
    renderAt("/robot/alice-0c85e/code");
    expect(await screen.findByText(/PAGE slug=alice-0c85e id=id1/)).toBeInTheDocument();
    expect(screen.getByText("XRPCode")).toBeInTheDocument(); // top bar logo
    expect(screen.queryByText(/Not connected/)).toBeNull();
    // Full-height column: the subpage container takes the rest of the window.
    const subpage = screen.getByTestId("subpage");
    expect(subpage).toHaveClass("min-h-0", "flex-1");
    expect(subpage.parentElement).toHaveClass("h-dvh", "flex-col");
  });

  it("two matches: renders the picker, not the subpage; picking navigates (replace) to the full slug", async () => {
    const a = summary("alice");
    const b = { ...summary("alice"), id: "id2", shortId: "11111" };
    setRobot({ robots: [a, b], robot: null, session: null, state: "disconnected" });
    renderAt("/robot/alice/twin");
    expect(await screen.findByText("Several robots match this address")).toBeInTheDocument();
    expect(screen.queryByText(/PAGE/)).toBeNull();
    // Choosing a robot resolves to one match; the same subpage opens under the full slug.
    await act(async () => {
      screen.getByText("CARD alice-11111").click();
      setRobot({ robots: [b], robot: b, session: null, state: "connected" });
    });
    expect(await screen.findByText(/PAGE slug=alice-11111 id=id2 at=\/robot\/alice-11111\/twin/)).toBeInTheDocument();
  });

  it("no match: renders the subpage and the Not connected banner", async () => {
    renderAt("/robot/ghost-abcde/code");
    expect(await screen.findByText(/PAGE slug=ghost-abcde id=null/)).toBeInTheDocument();
    expect(screen.getByText(/Not connected/)).toBeInTheDocument();
    // Collapsed to one line; Connect expands the prompt.
    expect(screen.queryByText(/CONNECT-PROMPT/)).toBeNull();
    await act(async () => screen.getByText("Connect").click());
    expect(screen.getByText("CONNECT-PROMPT ghost-abcde")).toBeInTheDocument();
  });

  it("a rename navigates (replace) to the new slug, keeping the subpage", async () => {
    setRobot({ robots: [summary("alice")], robot: summary("alice"), session: null, state: "connected" });
    renderAt("/robot/alice-0c85e/code");
    await screen.findByText(/PAGE slug=alice-0c85e/);
    await act(async () => setRobot({ robots: [summary("bob")], robot: summary("bob"), session: null, state: "connected" }));
    expect(await screen.findByText(/at=\/robot\/bob-0c85e\/code/)).toBeInTheDocument();
  });

  describe("landscape phone", () => {
    const original = window.matchMedia;
    beforeEach(() => {
      // A phone held sideways: both phone queries match.
      window.matchMedia = ((q: string) => ({
        matches: q === PHONE_QUERY || q === PHONE_LANDSCAPE_QUERY,
        media: q,
        addEventListener: () => {},
        removeEventListener: () => {},
      })) as never;
      setRobot({ robots: [summary("alice")], robot: summary("alice"), session: null, state: "connected" });
    });
    afterEach(() => {
      window.matchMedia = original;
    });

    it("Control fills the screen until the user asks for the navigation", async () => {
      renderAt("/robot/alice-0c85e/control");
      expect(await screen.findByText(/IMMERSIVE=true/)).toBeInTheDocument();
      expect(screen.queryByTestId("status-chip")).toBeNull();
      await act(async () => screen.getByText("show nav").click());
      expect(await screen.findByText(/IMMERSIVE=false/)).toBeInTheDocument();
      expect(screen.getByTestId("status-chip")).toBeInTheDocument();
    });

    it("other tabs keep the bars", async () => {
      renderAt("/robot/alice-0c85e/code");
      await screen.findByText(/PAGE slug=alice-0c85e/);
      expect(screen.getByTestId("status-chip")).toBeInTheDocument();
    });
  });
});
