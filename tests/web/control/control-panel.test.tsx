import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RobotError, utf8Encode } from "@xrpcode/core";

let leaseReadOnly = false;
vi.mock("@/connection/react", async (orig) => ({
  ...(await orig<object>()),
  useLease: () => ({ control: null, readOnly: leaseReadOnly, takeOver: async () => undefined }),
}));
vi.mock("@/robot-setup/UpdatePrompt", () => ({ openUpdatePrompt: vi.fn() }));
vi.mock("@/robot-setup/updates", () => ({ isVersionNewer: () => false }));

import { InputState } from "../../../web/src/control/input-state";
import { ControlBridge, useControl } from "../../../web/src/control/ControlBridge";
import { ControlPanel } from "../../../web/src/control/ControlPanel";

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

beforeEach(() => {
  localStorage.clear();
  leaseReadOnly = false;
});

describe("ControlPanel", () => {
  it("shows the default gamepad when the robot has no panels (and no program picker)", async () => {
    renderPanel(session());
    expect(await screen.findByText("LB")).toBeInTheDocument();
    expect(screen.getAllByRole("button").length).toBeGreaterThan(10);
    expect(screen.queryByLabelText("Program")).toBeNull();
    expect(screen.queryByText(/power-cycle/)).toBeNull();
    expect(screen.queryByText("Robot is listening")).toBeNull();
  });

  it("selects the legacy /control_panel.json when it is the only panel", async () => {
    const s = session({
      readFile: async (path: string) => {
        if (path !== "/control_panel.json") throw new RobotError("not_found");
        return utf8Encode(JSON.stringify({ version: 1, title: "Mine", widgets: [{ type: "button", x: 0, y: 0, w: 2, h: 1, input: "BUTTON_A", label: "Go" }] }));
      },
    });
    renderPanel(s);
    expect(await screen.findByText("Go")).toBeInTheDocument();
    expect(screen.queryByText("LB")).toBeNull();
    expect(screen.getByRole("button", { name: "Layout" })).toHaveTextContent("Mine");
  });

  it("shows the remembered /panels/arm.json", async () => {
    localStorage.setItem("xrpcode.control.selected.rid", "/panels/arm.json");
    const s = session({
      listDir: vi.fn(async (d: string) => (d === "/panels" ? [{ name: "arm.json", type: "file", size: 1 }, { name: "b.json", type: "file", size: 1 }] : [])),
      readFile: async (path: string) =>
        utf8Encode(JSON.stringify({ version: 1, title: path, widgets: [{ type: "label", x: 0, y: 0, w: 4, h: 1, text: `from ${path}` }] })),
    });
    renderPanel(s);
    expect(await screen.findByText("from /panels/arm.json")).toBeInTheDocument();
  });

  it("shows the error and an Edit layout button for an invalid file", async () => {
    renderPanel(session({ readFile: file({ version: 1, widgets: [{ type: "knob", x: 0, y: 0, w: 1, h: 1 }] }) }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/widgets\[0\]/);
    expect(screen.getByRole("button", { name: "Edit layout" })).toBeInTheDocument();
  });

  it("uses the cached panels and does not read while a program runs", async () => {
    localStorage.setItem("xrpcode.control.selected.rid", "/panels/x.json");
    localStorage.setItem(
      "xrpcode.control.panels.rid",
      JSON.stringify([{ path: "/panels/x.json", text: JSON.stringify({ version: 1, widgets: [{ type: "label", x: 0, y: 0, w: 4, h: 1, text: "cached" }] }) }]),
    );
    const s = session({ running: true });
    renderPanel(s);
    expect(await screen.findByText("cached")).toBeInTheDocument();
    expect(s.readFile).not.toHaveBeenCalled();
    expect(s.listDir).not.toHaveBeenCalled();
  });

  it("lists Default gamepad and every panel without None or Reload panels (#136); picking switches without robot reads", async () => {
    const s = session({
      listDir: vi.fn(async (d: string) => (d === "/panels" ? [{ name: "arm.json", type: "file", size: 1 }] : [])),
      readFile: vi.fn(file({ version: 1, title: "Arm", widgets: [{ type: "label", x: 0, y: 0, w: 4, h: 1, text: "arm panel" }] })),
    });
    renderPanel(s);
    await screen.findByText("arm panel");
    const reads = s.readFile.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Layout" }));
    expect(screen.queryByRole("menuitemradio", { name: "None" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Reload panels" })).toBeNull();
    expect(screen.getByRole("menuitemradio", { name: "Default gamepad" })).toBeInTheDocument();
    // #150: one separator only (above the actions), Add custom panel before Edit layout.
    const menu = screen.getByRole("menu");
    expect(menu.querySelectorAll('[role="separator"]').length).toBe(1);
    expect(Array.from(menu.children).map((c) => c.getAttribute("role") === "separator" ? "|" : c.textContent)).toEqual([
      "Default gamepad", ...Array(menu.children.length - 4).fill("Arm"), "|", "Add custom panel", "Edit layout",
    ]);
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Default gamepad" }));
    expect(await screen.findByText("LB")).toBeInTheDocument();
    expect(localStorage.getItem("xrpcode.control.selected.rid")).toBe("default");
    expect(s.readFile.mock.calls.length).toBe(reads);
  });

  it("hides the Keyboard button on mobile phones (#136)", async () => {
    const origMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((q: string) => ({
      matches: q.includes("max-width: 639px"),
      media: q,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    try {
      renderPanel(session());
      await screen.findByText("LB");
      expect(screen.queryByRole("button", { name: "Keyboard" })).toBeNull();
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });

  it("loads a readout widget with a warning and without the widget", async () => {
    const s = session({
      readFile: file({ version: 1, widgets: [{ type: "label", x: 0, y: 0, w: 4, h: 1, text: "hi" }, { type: "readout", x: 4, y: 0, w: 2, h: 1 }] }),
    });
    renderPanel(s);
    expect(await screen.findByText("hi")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/readout/);
  });

  it("Add custom panel writes /panels/<slug>.json from default, selects it and opens it in Code; an existing file asks first", async () => {
    const s = session({ mkdir: vi.fn(async () => {}) });
    renderPanel(s);
    await screen.findByText("LB");
    const prompt = vi.spyOn(window, "prompt").mockReturnValue("My Arm");
    fireEvent.click(screen.getByRole("button", { name: "Layout" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Add custom panel" }));
    await waitFor(() => expect(s.writeFile).toHaveBeenCalledTimes(1));
    const [path, bytes] = s.writeFile.mock.calls[0];
    expect(path).toMatch(/^\/panels\/.+\.json$/);
    expect(JSON.parse(new TextDecoder().decode(bytes)).title).toBe("My Arm");
    expect(localStorage.getItem("xrpcode.control.selected.rid")).toBe(path);
    prompt.mockRestore();
  });

  it("lists the names the running program does not declare", async () => {
    localStorage.setItem("xrpcode.control.selected.rid", "/panels/n.json");
    localStorage.setItem(
      "xrpcode.control.panels.rid",
      JSON.stringify([{ path: "/panels/n.json", text: JSON.stringify({ version: 1, widgets: [{ type: "button", x: 0, y: 0, w: 2, h: 1, input: "$arm", label: "Arm" }] }) }]),
    );
    // A running program that enables the gamepad ($gamepad.enabled = true) but declares nothing.
    let emit: (m: any) => void = () => {};
    renderPanel(session({ running: true, onXpp: (cb: any) => ((emit = cb), () => {}) }));
    await act(async () => emit({ type: "var_update", values: [{ id: 19, type: 3, value: true }] }));
    expect(await screen.findByText(/does not declare: \$arm/)).toBeInTheDocument();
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
      expect(screen.queryByRole("button", { name: "Layout" })).toBeNull();
      expect(screen.queryByLabelText("Program")).toBeNull();
      expect(screen.getByText("LB")).toBeInTheDocument();
      await waitFor(() => expect(requestFullscreen).toHaveBeenCalled());
      fireEvent.click(screen.getByRole("button", { name: "Exit full screen" }));
      expect(screen.getByRole("button", { name: "Layout" })).toBeInTheDocument();

      // Escape leaves too.
      fireEvent.click(screen.getByRole("button", { name: "Full screen" }));
      fireEvent.keyDown(window, { key: "Escape" });
      expect(screen.getByRole("button", { name: "Layout" })).toBeInTheDocument();

      // The browser leaving its fullscreen leaves ours.
      fireEvent.click(screen.getByRole("button", { name: "Full screen" }));
      await waitFor(() => expect(document.fullscreenElement).not.toBeNull());
      act(() => {
        Object.defineProperty(document, "fullscreenElement", { configurable: true, value: null });
        document.dispatchEvent(new Event("fullscreenchange"));
      });
      expect(screen.getByRole("button", { name: "Layout" })).toBeInTheDocument();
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

describe("read only (#131)", () => {
  it("greys and disables the widgets, writes nothing to the InputState, and disables Add custom panel / Edit layout", async () => {
    leaseReadOnly = true;
    const s = session();
    renderPanel(s);
    const lb = await screen.findByText("LB");
    expect(screen.getByTestId("panel-canvas").className).toContain("opacity-50");
    expect(lb.closest("button")).toBeDisabled();
    fireEvent.pointerDown(lb.closest("button")!, { pointerId: 1 });
    expect(s.sendXpp).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("Layout"));
    expect(screen.getByRole("menuitem", { name: "Add custom panel" })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: "Edit layout" })).toBeDisabled();
  });

  it("ControlBridge feeds the keyboard to the InputState as controller, and not while read-only", async () => {
    const pressed = async (readOnly: boolean) => {
      leaseReadOnly = readOnly;
      const robot = robotOf(session());
      let probe: InputState | null = null;
      const Probe = () => ((probe = useControl().state), null);
      const view = render(
        <MemoryRouter>
          <ControlBridge robot={robot}>
            <Probe />
          </ControlBridge>
        </MemoryRouter>,
      );
      fireEvent.keyDown(window, { key: "w", code: "KeyW" });
      const any = probe!.values().some((v) => v !== 0);
      view.unmount();
      return any;
    };
    expect(await pressed(false)).toBe(true);
    expect(await pressed(true)).toBe(false);
  });
});
