// Download page and the Agent tab outside the app (specs/site.md -> "tests/web/site/download.test.tsx").
import { render, screen } from "@testing-library/react";
import { createRoutesStub } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/connection/react", async () => (await import("./mock-modules")).connectionReact);
vi.mock("@/agent/AgentChat", async () => (await import("./mock-modules")).agentChat);
vi.mock("@/site/RobotContext", () => ({ useCurrentRobot: () => ({ slug: "alice-0c85e" }) }));
vi.mock("@/vendor/xrpweb/locales/en/en.json", () => ({ default: {} }));
vi.mock("@/vendor/xrpweb/locales/es/es.json", () => ({ default: {} }));
vi.mock("@/vendor/xrpweb/locales/en/blockly.json", () => ({ default: {} }));
vi.mock("@/vendor/xrpweb/locales/es/blockly.json", () => ({ default: {} }));

import DownloadPage from "../../../web/src/app/routes/download";
import Agent from "../../../web/src/app/routes/agent";
import { ThemeProvider } from "../../../web/src/site/theme";
import { useConnection } from "./mock-modules";

/** A laptop: no phone media query matches. */
beforeEach(() => {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as never;
});

function connection(over: Record<string, unknown>) {
  useConnection.mockReturnValue({ mode: "browser", robots: [], connect: vi.fn(), env: { os: "windows", mobile: false }, app: null, ...over } as never);
}

function renderAt(path: string) {
  const Stub = createRoutesStub([
    { path: "/download", Component: DownloadPage },
    { path: "/:slug/agent", Component: Agent },
  ]);
  return render(
    <ThemeProvider>
      <Stub initialEntries={[path]} />
    </ThemeProvider>,
  );
}

describe("Download page", () => {
  it("offers both installers, the visitor's platform first-class", async () => {
    connection({ env: { os: "macos", mobile: false } });
    renderAt("/download");
    const mac = await screen.findByRole("link", { name: /Download for macOS/ });
    const win = screen.getByRole("link", { name: /Download for Windows/ });
    expect(mac).toHaveAttribute("href", "/download/macos");
    expect(win).toHaveAttribute("href", "/download/windows");
    expect(mac.className).toContain("btn-primary");
    expect(win.className).toContain("btn-secondary");
    expect(screen.queryByTestId("phone-note")).toBeNull();
  });

  it("shows the running version in app mode", async () => {
    connection({ mode: "app", app: { version: "0.2.0" } });
    renderAt("/download");
    expect(await screen.findByTestId("app-running")).toHaveTextContent("XRPVibe v0.2.0 is running.");
  });

  it("tells phone visitors the app is for laptops", async () => {
    connection({ env: { os: "ios", mobile: true } });
    renderAt("/download");
    expect(await screen.findByTestId("phone-note")).toHaveTextContent(/laptops/);
  });
});

describe("Agent tab outside the app", () => {
  it("sends laptops to the Download page", async () => {
    connection({});
    renderAt("/alice-0c85e/agent");
    expect(await screen.findByRole("heading", { name: "XRPVibe" })).toBeInTheDocument();
  });

  it("tells phones to use a laptop", async () => {
    connection({ env: { os: "android", mobile: true } });
    renderAt("/alice-0c85e/agent");
    expect(await screen.findByText(/The agent works on a laptop/)).toBeInTheDocument();
  });

  it("shows the chat in app mode", async () => {
    connection({ mode: "app" });
    renderAt("/alice-0c85e/agent");
    expect(await screen.findByText("AGENT-CHAT")).toBeInTheDocument();
  });
});
