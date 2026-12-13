import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RobotError, utf8Encode } from "@xrpcode/core";

vi.mock("@/robot-setup/UpdatePrompt", () => ({ openUpdatePrompt: vi.fn() }));
vi.mock("@/robot-setup/updates", () => ({ isVersionNewer: () => false }));

import { ControlBridge } from "../../../web/src/control/ControlBridge";
import { ControlPanel } from "../../../web/src/control/ControlPanel";
import { DEFAULT_LAYOUT } from "../../../web/src/control/default-layout";

function session(over: Record<string, unknown> = {}): any {
  return {
    running: false,
    xppActive: false,
    readFile: vi.fn(async () => {
      throw new RobotError("not_found");
    }),
    writeFile: vi.fn(async () => {}),
    listDir: vi.fn(async () => []),
    info: vi.fn(async () => ({ xrplib: "2.2.1" })),
    onXpp: () => () => {},
    onXppActive: () => () => {},
    sendXpp: vi.fn(async () => {}),
    ...over,
  };
}
const robotOf = (s: any): any => ({ slug: "bob-1", summary: null, session: s, state: "connected", robotId: "rid" });
const file = (o: unknown) => async () => utf8Encode(typeof o === "string" ? o : JSON.stringify(o));

function renderPanel(s: any) {
  const robot = robotOf(s);
  return render(
    <MemoryRouter>
      <ControlBridge robot={robot}>
        <ControlPanel robot={robot} />
      </ControlBridge>
    </MemoryRouter>,
  );
}

beforeEach(() => localStorage.clear());

describe("ControlPanel", () => {
  it("shows the default gamepad when /control_panel.json is missing (and no program picker)", async () => {
    renderPanel(session());
    expect(await screen.findByText("LB")).toBeInTheDocument();
    expect(screen.getAllByRole("button").length).toBeGreaterThan(10);
    expect(screen.queryByLabelText("Program")).toBeNull();
    expect(screen.getByText(/power-cycle/)).toBeInTheDocument();
  });

  it("shows the widgets of a valid file", async () => {
    const s = session({ readFile: file({ version: 1, title: "Mine", widgets: [{ type: "button", x: 0, y: 0, w: 2, h: 1, input: "BUTTON_A", label: "Go" }] }) });
    renderPanel(s);
    expect(await screen.findByText("Go")).toBeInTheDocument();
    expect(screen.queryByText("LB")).toBeNull();
    expect(screen.getByText("Mine")).toBeInTheDocument();
  });

  it("shows the error and an Edit layout button for an invalid file", async () => {
    renderPanel(session({ readFile: file({ version: 1, widgets: [{ type: "knob", x: 0, y: 0, w: 1, h: 1 }] }) }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/widgets\[0\]/);
    expect(screen.getByRole("button", { name: "Edit layout" })).toBeInTheDocument();
  });

  it("uses the cached layout and does not read while a program runs", async () => {
    localStorage.setItem("xrpcode.control.layout.rid", JSON.stringify({ version: 1, widgets: [{ type: "label", x: 0, y: 0, w: 4, h: 1, text: "cached" }] }));
    const s = session({ running: true });
    renderPanel(s);
    expect(await screen.findByText("cached")).toBeInTheDocument();
    expect(s.readFile).not.toHaveBeenCalled();
  });

  it("loads a readout widget with a warning and without the widget", async () => {
    const s = session({
      readFile: file({ version: 1, widgets: [{ type: "label", x: 0, y: 0, w: 4, h: 1, text: "hi" }, { type: "readout", x: 4, y: 0, w: 2, h: 1 }] }),
    });
    renderPanel(s);
    expect(await screen.findByText("hi")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/readout/);
  });

  it("asks before overwriting an existing file in Create from default", async () => {
    const s = session({ readFile: file({ version: 1, widgets: [{ type: "label", x: 0, y: 0, w: 4, h: 1, text: "hi" }] }) });
    renderPanel(s);
    await screen.findByText("hi");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Create from default" }));
    expect(confirm).toHaveBeenCalled();
    expect(s.writeFile).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Create from default" }));
    await waitFor(() => expect(s.writeFile).toHaveBeenCalledTimes(1));
    expect(s.writeFile.mock.calls[0][0]).toBe("/control_panel.json");
    expect(JSON.parse(new TextDecoder().decode(s.writeFile.mock.calls[0][1]))).toEqual(DEFAULT_LAYOUT);
  });

  it("a held button writes the touch source and sends nothing when no robot listens", async () => {
    const s = session();
    renderPanel(s);
    const a = await screen.findByText("Back");
    await act(async () => {
      fireEvent.pointerDown(a, { pointerId: 1 });
    });
    expect(a).toHaveAttribute("aria-pressed", "true");
    await act(async () => {
      fireEvent.pointerUp(a, { pointerId: 1 });
    });
    expect(a).toHaveAttribute("aria-pressed", "false");
    expect(s.sendXpp).not.toHaveBeenCalled();
  });
});

// Full screen (issues #78 and #76): see specs/control-panel.md -> ControlPanel "Full screen".
describe("ControlPanel full screen", () => {
  it("hides everything but the canvas and an Exit button, and restores on Exit / Escape / fullscreenchange", async () => {
    const requestFullscreen = vi.fn(async function (this: HTMLElement) {
      Object.defineProperty(document, "fullscreenElement", { configurable: true, value: this });
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    (HTMLElement.prototype as any).requestFullscreen = requestFullscreen;
    try {
      renderPanel(session());
      await screen.findByText("LB");

      // Enter, then leave with the Exit button.
      fireEvent.click(screen.getByRole("button", { name: "Full screen" }));
      expect(screen.queryByRole("button", { name: "Menu" })).toBeNull();
      expect(screen.queryByLabelText("Program")).toBeNull();
      expect(screen.getByText("LB")).toBeInTheDocument();
      await waitFor(() => expect(requestFullscreen).toHaveBeenCalled());
      fireEvent.click(screen.getByRole("button", { name: "Exit full screen" }));
      expect(screen.getByRole("button", { name: "Menu" })).toBeInTheDocument();

      // Escape leaves too.
      fireEvent.click(screen.getByRole("button", { name: "Full screen" }));
      fireEvent.keyDown(window, { key: "Escape" });
      expect(screen.getByRole("button", { name: "Menu" })).toBeInTheDocument();

      // The browser leaving its fullscreen leaves ours.
      fireEvent.click(screen.getByRole("button", { name: "Full screen" }));
      await waitFor(() => expect(document.fullscreenElement).not.toBeNull());
      act(() => {
        Object.defineProperty(document, "fullscreenElement", { configurable: true, value: null });
        document.dispatchEvent(new Event("fullscreenchange"));
      });
      expect(screen.getByRole("button", { name: "Menu" })).toBeInTheDocument();
    } finally {
      delete (HTMLElement.prototype as any).requestFullscreen;
      Object.defineProperty(document, "fullscreenElement", { configurable: true, value: null });
    }
  });

  it("offers Full screen instead of the grid when the canvas is too small", async () => {
    const RO = globalThis.ResizeObserver;
    const rect = HTMLElement.prototype.getBoundingClientRect;
    // A 600 x 150 px area: 12 x 6 grid -> 25 px cells, under the 44 px minimum.
    (globalThis as any).ResizeObserver = class { observe() {} disconnect() {} };
    HTMLElement.prototype.getBoundingClientRect = () => ({ width: 600, height: 150, top: 0, left: 0, right: 600, bottom: 150, x: 0, y: 0, toJSON() {} }) as DOMRect;
    try {
      renderPanel(session());
      // The header button is there at once; the canvas one once the layout has loaded.
      await waitFor(() => expect(screen.getAllByRole("button", { name: /Full screen/ })).toHaveLength(2));
      const buttons = screen.getAllByRole("button", { name: /Full screen/ });
      expect(screen.queryByTestId("panel-canvas")).toBeNull();
      fireEvent.click(buttons[buttons.length - 1]); // the canvas one (the header one comes first)
      expect(screen.getByRole("button", { name: "Exit full screen" })).toBeInTheDocument();
      expect(screen.getByText("Enlarge the window or rotate your phone")).toBeInTheDocument();
    } finally {
      (globalThis as any).ResizeObserver = RO;
      HTMLElement.prototype.getBoundingClientRect = rect;
    }
  });
});
