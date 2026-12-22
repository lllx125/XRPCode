// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The app's end of the socket: `ask` sends a request, `sent` holds what the page answered.
const app = vi.hoisted(() => ({ sent: [] as any[], handlers: null as any }));
vi.mock("@/connection/app-client", () => ({
  appSocket: (_path: string, handlers: any) => {
    app.handlers = handlers;
    return { send: (d: string) => app.sent.push(JSON.parse(d)), close: () => undefined };
  },
}));
vi.mock("@/coding/store", () => ({ useCodingStore: { getState: () => ({ robots: { a1: { activePath: "/start.py" } } }) } }));
vi.mock("@/coding/workspace-client", () => ({
  workspaceClient: {
    info: async () => ({ path: "/repo", syncRoot: "robot" }),
    gitStatus: async () => ({ remote: "github.com/x/y" }),
  },
}));
vi.mock("@/coding/repo/RepoDialogs", () => ({
  CommitPushDialog: (p: any) => <div>{`DIALOG ${p.initialSetup} ${p.initialMessage} ${p.folder} ${p.remote}`}</div>,
}));
const resolve = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/agent/agent-client", () => ({ agentClient: { resolve } }));
vi.mock("@/agent/screenshot", () => ({ takeScreenshot: () => Promise.reject(new Error("no canvas")) }));

const local = vi.hoisted(() => ({
  setupWifi: vi.fn(async () => ({ ip: "10.0.0.5" })),
  restart: vi.fn(async (_s: unknown, again: () => Promise<void>) => again()),
  reconnect: vi.fn(async () => undefined),
  setName: vi.fn(async () => undefined),
}));
vi.mock("@/connection/react", () => ({ useConnection: () => ({ reconnect: local.reconnect }) }));
vi.mock("@/site/RobotContext", () => ({ useCurrentRobot: () => ({ session: { fake: true } }) }));
vi.mock("@/robot-setup/updates", () => ({ restart: local.restart }));
vi.mock("@/components/connection/saved-networks", () => ({
  loadSavedNetworks: () => [{ ssid: "Lab", password: "saved" }],
  rememberChoice: () => false,
  rememberNetwork: vi.fn(),
}));
vi.mock("@/xrp-local/wifi", async (original) => ({ ...(await original<object>()), setupWifi: local.setupWifi }));
vi.mock("@/xrp-local/robot-config", () => ({
  setName: local.setName,
  readConfig: async () => ({ name: "bob", wifi: { ssid: "Lab" } }),
  wirelessMode: () => "wifi",
}));

import { PageBridge } from "@/agent/PageBridge";
import { setSelectionReader } from "@/coding/editor-selection";

const Where = () => {
  const l = useLocation();
  return <div data-testid="where">{l.pathname + l.search}</div>;
};
const show = (subpage: string) =>
  render(
    <MemoryRouter>
      <PageBridge robotId="a1" slug="alice-a1b2c" subpage={subpage} />
      <Where />
    </MemoryRouter>,
  );
async function ask(action: string, args = {}) {
  app.sent.length = 0;
  app.handlers.onMessage(JSON.stringify({ type: "request", id: "1", action, args }));
  await waitFor(() => expect(app.sent).toHaveLength(1));
  return app.sent[0];
}

beforeEach(() => void (app.sent.length = 0));
afterEach(() => {
  cleanup();
  setSelectionReader(null);
});

describe("PageBridge (#189, #191)", () => {
  it("announces the page on open and focus", () => {
    show("code");
    app.handlers.onOpen();
    window.dispatchEvent(new Event("focus"));
    expect(app.sent).toEqual([{ type: "active" }, { type: "active" }]);
  });

  it("reports the open tab, file and selection", async () => {
    const selection = { text: "x = 1", startLine: 2, endLine: 2 };
    setSelectionReader(() => selection);
    show("code");
    expect((await ask("current_page")).result).toEqual({ robot: "alice-a1b2c", subpage: "code", openFile: "/start.py", selection });
    cleanup();
    show("twin");
    expect((await ask("current_page")).result).toEqual({ robot: "alice-a1b2c", subpage: "robot", openFile: null, selection: null });
  });

  it("opens tabs and files", async () => {
    show("twin");
    await ask("open_page", { subpage: "code", file: "/lib/a b.py" });
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/robot/alice-a1b2c/code?open=%2Flib%2Fa%20b.py"));
    await ask("open_page", { subpage: "robot" });
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/robot/alice-a1b2c/twin"));
  });

  it("answers failures with an error", async () => {
    show("twin");
    expect(await ask("screenshot", { target: "twin" })).toEqual({ type: "reply", id: "1", error: "no canvas" });
  });

  it("shows the commit dialog at the missing step", async () => {
    show("agent");
    await ask("git_setup", { setup: "git_auth", message: "Add turn" });
    expect(await screen.findByText("DIALOG git_auth Add turn /repo/robot github.com/x/y")).toBeTruthy();
  });

  it("sets up Wi-Fi with the remembered password and restarts (#190)", async () => {
    show("agent");
    expect((await ask("configure_wifi", { ssid: "Lab" })).result).toEqual({ ip: "10.0.0.5" });
    expect(local.setupWifi).toHaveBeenCalledWith({ fake: true }, { ssid: "Lab", password: "saved" });
    expect(local.reconnect).toHaveBeenCalledWith("a1");
    expect((await ask("configure_wifi", { ssid: "Other" })).error).toMatch(/does not remember/);
    local.setupWifi.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "wifi_failed", status: -3 }));
    expect((await ask("configure_wifi", { ssid: "Lab" })).error).toBe("Wrong Wi-Fi password.");
  });

  it("asks before an outside agent moves the robot (#180)", async () => {
    show("code");
    const push = (pending: unknown[]) => act(() => app.handlers.onMessage(JSON.stringify({ type: "approvals", pending })));
    push([{ requestId: "q1", agent: "Claude Code", summary: "Run /main.py on alice", detail: "{}" }]);
    expect(screen.getByRole("alertdialog").textContent).toContain("Claude Code wants to: Run /main.py on alice");
    fireEvent.click(screen.getByText("Allow"));
    expect(resolve).toHaveBeenCalledWith("q1", "accept");
    push([]);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("renames and reports the settings (#190)", async () => {
    show("agent");
    expect((await ask("robot_settings", { name: "bob" })).result).toEqual({ name: "bob", wirelessMode: "wifi", wifiNetwork: "Lab" });
    expect(local.setName).toHaveBeenCalledWith({ fake: true }, "bob");
  });
});
