// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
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
vi.mock("@/agent/screenshot", () => ({ takeScreenshot: () => Promise.reject(new Error("no canvas")) }));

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
});
