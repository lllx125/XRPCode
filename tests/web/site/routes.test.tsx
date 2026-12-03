import { render, screen } from "@testing-library/react";
import { createRoutesStub } from "react-router";
import type { RouteConfigEntry } from "@react-router/dev/routes";
import { describe, expect, it, vi } from "vitest";

vi.mock("@xrpcode/core", async () => (await import("./mock-modules")).core);
vi.mock("@/connection/react", async () => (await import("./mock-modules")).connectionReact);
vi.mock("@/control/ControlBridge", async () => (await import("./mock-modules")).controlBridge);
vi.mock("@/control/ControlPanel", async () => (await import("./mock-modules")).controlPanel);
vi.mock("@/coding/CodingPanel", async () => (await import("./mock-modules")).codingPanel);
vi.mock("@/twin/DigitalTwin", async () => (await import("./mock-modules")).digitalTwin);
vi.mock("@/twin/ThumbnailProvider", async () => (await import("./mock-modules")).thumbnailProvider);
vi.mock("@/agent/AgentChat", async () => (await import("./mock-modules")).agentChat);
vi.mock("@/robot-setup/UpdatePrompt", async () => (await import("./mock-modules")).updatePrompt);
vi.mock("@/components/connection/ConnectPrompt", async () => (await import("./mock-modules")).connectPrompt);
vi.mock("@/components/connection/ConnectionTab", async () => (await import("./mock-modules")).connectionTab);
vi.mock("@/components/connection/AppGate", async () => (await import("./mock-modules")).appGate);
vi.mock("@/components/connection/ConnectionPanel", async () => (await import("./mock-modules")).connectionPanel);
vi.mock("@/components/connection/RobotCard", async () => (await import("./mock-modules")).robotCard);
// i18n.ts imports XRPWeb's vendored locale files, which Coding Panel's script generates.
vi.mock("@/vendor/xrpweb/locales/en/en.json", () => ({ default: {} }));
vi.mock("@/vendor/xrpweb/locales/es/es.json", () => ({ default: {} }));
vi.mock("@/vendor/xrpweb/locales/en/blockly.json", () => ({ default: {} }));
vi.mock("@/vendor/xrpweb/locales/es/blockly.json", () => ({ default: {} }));

import routeConfig from "../../../web/src/app/routes";
import { useRobot } from "./mock-modules";
import { DEFAULT_SUBPAGE, PHONE_QUERY, SUBPAGES, defaultSubpage, robotHref, subpageHref } from "../../../web/src/site/routes";
import { ThemeProvider } from "../../../web/src/site/theme";

describe("site routes helpers", () => {
  it("builds subpage hrefs and lists subpages in top-bar order", () => {
    expect(subpageHref("alice-0c85e", "code")).toBe("/robot/alice-0c85e/code");
    expect(robotHref("alice-0c85e")).toBe("/robot/alice-0c85e");
    expect(SUBPAGES.map((s) => s.id)).toEqual(["code", "control", "twin", "agent", "connection"]);
    expect(SUBPAGES.find((s) => s.id === "agent")?.needsApp).toBe(true);
    expect(DEFAULT_SUBPAGE).toBe("code");
  });
});

// Route modules that belong to other modules (Doc) and do not exist yet get stand-ins.
const DOC_COMPONENT = () => <div>DOCS-ROUTE</div>;
const modules = import.meta.glob("../../../web/src/app/routes/*.tsx");

/** Turn the real route table into stub routes, importing each route module up front. */
async function toStubRoutes(entries: RouteConfigEntry[]): Promise<any[]> {
  return Promise.all(
    entries.map(async (e) => {
      let Component: any;
      if (e.file === "routes/docs.tsx") {
        Component = DOC_COMPONENT;
      } else {
        const loader = modules["../../../web/src/app/routes/" + e.file.replace("routes/", "")];
        // Resource routes (llms.txt.ts, ...) have no component.
        if (loader) Component = ((await loader()) as any).default;
      }
      return {
        id: e.id,
        path: e.path,
        index: e.index,
        Component,
        children: e.children ? await toStubRoutes(e.children) : undefined,
      };
    }),
  );
}

async function renderAt(path: string) {
  const Stub = createRoutesStub(await toStubRoutes(routeConfig as RouteConfigEntry[]));
  return render(
    <ThemeProvider>
      <Stub initialEntries={[path]} />
    </ThemeProvider>,
  );
}

describe("defaultSubpage", () => {
  it("is Control on a phone and Code otherwise", () => {
    const original = window.matchMedia;
    // A phone: the query matches.
    window.matchMedia = ((q: string) => ({ matches: q === PHONE_QUERY })) as never;
    expect(defaultSubpage()).toBe("control");
    // A laptop: nothing matches.
    window.matchMedia = (() => ({ matches: false })) as never;
    expect(defaultSubpage()).toBe("code");
    // No matchMedia at all (old browsers, some test setups).
    window.matchMedia = undefined as never;
    expect(defaultSubpage()).toBe("code");
    window.matchMedia = original;
  });
});

describe("route table", () => {
  it("sends /docs/x to Doc's route, not :slug", async () => {
    await renderAt("/docs/x");
    expect(await screen.findByText("DOCS-ROUTE")).toBeInTheDocument();
  });

  it("redirects /robot/alice-0c85e to its Code tab", async () => {
    useRobot.mockReturnValue({ robots: [], robot: null, session: null, state: "disconnected" });
    await renderAt("/robot/alice-0c85e");
    expect(await screen.findByText("CODING-PANEL")).toBeInTheDocument();
  });

  it("opens a robot named like a site path (/robot/docs/control)", async () => {
    useRobot.mockReturnValue({ robots: [], robot: null, session: null, state: "disconnected" });
    await renderAt("/robot/docs/control");
    expect(await screen.findByText("CONTROL-PANEL")).toBeInTheDocument();
  });

  it("redirects old /<slug>/<tab> links to /robot/<slug>/<tab>", async () => {
    useRobot.mockReturnValue({ robots: [], robot: null, session: null, state: "disconnected" });
    await renderAt("/alice-0c85e/control?x=1");
    expect(await screen.findByText("CONTROL-PANEL")).toBeInTheDocument();
  });

  it("does not treat /download as a robot", async () => {
    await renderAt("/download");
    expect(await screen.findByRole("heading", { name: "xrpVibe" })).toBeInTheDocument();
  });

  it.each(["/robot/alice-0c85e/foo", "/a/b/c"])("renders not-found for %s", async (path) => {
    useRobot.mockReturnValue({ robots: [], robot: null, session: null, state: "disconnected" });
    await renderAt(path);
    expect(await screen.findByText("Page not found")).toBeInTheDocument();
  });
});
