import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { probeApp } = vi.hoisted(() => ({ probeApp: vi.fn() }));
vi.mock("@/connection/app-client", () => ({ probeApp }));
vi.mock("@/agent/AgentSidebar", () => ({
  AgentSidebar: ({ robot, onClose }: { robot: { slug: string }; onClose(): void }) => (
    <button onClick={onClose}>SIDEBAR {robot.slug}</button>
  ),
}));

import { useDocsAgent } from "../../../web/src/docs/docs-agent";
import { writeLastRobot } from "../../../web/src/site/agent-sidebar";
import { PHONE_QUERY } from "../../../web/src/site/routes";

/** Stands in for the docs layout: shows the button and the panel. */
function Layout() {
  const { button, aiChat } = useDocsAgent();
  return (
    <>
      {button}
      {aiChat?.panel}
    </>
  );
}
const show = () => act(async () => void render(<Layout />));
const toggleButton = () => screen.queryByRole("button", { name: "Agent sidebar" });

const matchMedia = window.matchMedia;
beforeEach(() => {
  localStorage.clear();
  probeApp.mockReset().mockResolvedValue({ version: "1.0.0" });
});
afterEach(() => {
  window.matchMedia = matchMedia;
});

it("never probes the app without a last robot or on a phone", async () => {
  await show();
  writeLastRobot({ slug: "bob-0c85e", robotId: "b" });
  window.matchMedia = ((q: string) => ({
    matches: q === PHONE_QUERY,
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as never;
  await show();
  expect(probeApp).not.toHaveBeenCalled();
  expect(toggleButton()).toBeNull();
});

it("appears once the app runs", async () => {
  writeLastRobot({ slug: "bob-0c85e", robotId: "b" });
  probeApp.mockResolvedValueOnce(null);
  await show();
  expect(toggleButton()).toBeNull();
  await act(async () => void window.dispatchEvent(new Event("focus")));
  expect(toggleButton()).not.toBeNull();
});

it("opens and closes the last robot's chat and remembers it", async () => {
  writeLastRobot({ slug: "bob-0c85e", robotId: "b" });
  await show();
  expect(screen.queryByText(/SIDEBAR/)).toBeNull();
  await act(async () => toggleButton()!.click());
  const panel = await screen.findByText("SIDEBAR bob-0c85e");
  expect(localStorage.getItem("xrpcode.agentSidebar")).toBe("open");
  await act(async () => panel.click());
  expect(screen.queryByText(/SIDEBAR/)).toBeNull();
  expect(localStorage.getItem("xrpcode.agentSidebar")).toBeNull();
});

it("shows the panel at once when it was left open", async () => {
  writeLastRobot({ slug: "bob-0c85e", robotId: "b" });
  localStorage.setItem("xrpcode.agentSidebar", "open");
  await show();
  expect(await screen.findByText("SIDEBAR bob-0c85e")).toBeTruthy();
});
