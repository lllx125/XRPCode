// CodingPanel with the editors, console and sibling modules mocked: tests the wiring only.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useCodingStore } from "@/coding/store";
import { MemorySource } from "./memory-source";

const source = new MemorySource({ "/main.py": "print(1)", "/README.md": "# Title\n\nhello" });
let mode = "browser";
let leaseReadOnly = false;

vi.mock("@/connection/react", () => ({ useConnection: () => ({ mode }), useLease: () => ({ control: null, readOnly: leaseReadOnly, takeOver: async () => undefined }) }));
vi.mock("@/robot-setup/PowerDialogs", () => ({ PowerDialogs: () => null }));
vi.mock("@/robot-setup/power", () => ({ checkPower: async () => "ok" }));
vi.mock("@/coding/file-source", async (orig) => ({ ...(await orig<object>()), fileSourceFor: () => source }));
vi.mock("@/coding/PythonEditor", () => ({ default: (p: { text: string; readOnly?: boolean }) => <pre data-testid="python-editor" data-readonly={String(!!p.readOnly)}>{p.text}</pre> }));
vi.mock("@/coding/BlocklyEditor", () => ({ default: () => <div data-testid="blockly-editor" /> }));
vi.mock("@/coding/ConflictDialog", () => ({ ConflictDialog: () => null }));
vi.mock("@/coding/monaco/setup", () => ({ monaco: {}, ensureMonacoInitialized: async () => undefined }));
vi.mock("@/coding/Console", () => ({ Console: () => <div data-testid="console" /> }));
const launcher = vi.hoisted(() => ({ ensure: vi.fn(async (_s: unknown) => ({ changed: false, message: null as string | null })) }));
vi.mock("@/xrp-local/launcher", () => ({ ensureStartLauncher: (s: unknown) => launcher.ensure(s) }));
vi.mock("@/coding/repo/RepoBar", () => ({ RepoBar: () => <div data-testid="repo-bar" /> }));
vi.mock("@/coding/blockly/plugins", () => ({ pluginManagerFor: () => ({ check: async () => undefined }) }));
vi.mock("@/coding/FileTree", () => ({
  FileTree: (p: { onOpen: (path: string) => void; readOnly?: boolean }) => <button data-readonly={String(!!p.readOnly)} onClick={() => p.onOpen("/main.py")}>open-main</button>,
}));

import { CodingPanel } from "@/coding/CodingPanel";

const sessionMock = { running: false, onConsole: () => () => undefined, info: vi.fn(async () => ({})), stop: vi.fn() };
const robot = { slug: "xrp-1", robotId: null, session: sessionMock, summary: null, state: "connected" } as never;

function mount(url = "/") {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <CodingPanel robot={robot} />
    </MemoryRouter>,
  );
}

describe("CodingPanel", () => {
  beforeEach(() => {
    useCodingStore.setState({ robots: {} });
    mode = "browser";
    leaseReadOnly = false;
  });

  it("opens a file from the tree in the Python editor", async () => {
    mount();
    fireEvent.click(screen.getByText("open-main"));
    expect(await screen.findByTestId("python-editor")).toHaveTextContent("print(1)");
  });

  it("opens the file named by ?open=", async () => {
    mount("/?open=/main.py");
    expect(await screen.findByTestId("python-editor")).toBeInTheDocument();
  });

  it("has no File or View menu (#159) and shows the repo bar (#157)", () => {
    mount();
    expect(screen.getByTestId("repo-bar")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "File" })).toBeNull();
    expect(screen.queryByRole("button", { name: "View" })).toBeNull();
    expect(screen.getByRole("button", { name: "Run" })).toBeInTheDocument();
  });

  it("Ctrl+= raises, Ctrl+- lowers and Ctrl+0 resets the font size (#159)", () => {
    useCodingStore.setState({ fontSize: 14 });
    mount();
    const root = screen.getByRole("button", { name: "Run" });
    fireEvent.keyDown(root, { key: "=", ctrlKey: true });
    expect(useCodingStore.getState().fontSize).toBe(15);
    fireEvent.keyDown(root, { key: "-", ctrlKey: true });
    fireEvent.keyDown(root, { key: "-", ctrlKey: true });
    expect(useCodingStore.getState().fontSize).toBe(13);
    fireEvent.keyDown(root, { key: "0", metaKey: true });
    expect(useCodingStore.getState().fontSize).toBe(14);
  });

  it("shows a rendered markdown preview beside a .md tab and the toggle hides it (#159)", async () => {
    useCodingStore.setState({ markdownPreview: true });
    mount("/?open=/README.md");
    const preview = await screen.findByLabelText("Markdown preview");
    await waitFor(() => expect(preview.querySelector("h1")?.textContent).toBe("Title"));
    fireEvent.click(screen.getByRole("button", { name: "Toggle markdown preview" }));
    expect(screen.queryByLabelText("Markdown preview")).toBeNull();
  });

  it("shows no markdown toggle for a Python tab", async () => {
    mount("/?open=/main.py");
    await screen.findByTestId("python-editor");
    expect(screen.queryByRole("button", { name: "Toggle markdown preview" })).toBeNull();
  });

  it("saves the active tab", async () => {
    mount();
    fireEvent.click(screen.getByText("open-main"));
    await screen.findByTestId("python-editor");
    useCodingStore.getState().setText("xrp-1", "/main.py", "print(2)");
    fireEvent.click(screen.getAllByText("Save")[0]);
    await waitFor(() => expect(source.text("/main.py")).toBe("print(2)"));
  });

  it("Ctrl+S outside the editor saves the open file (#161)", async () => {
    mount();
    fireEvent.click(screen.getByText("open-main"));
    await screen.findByTestId("python-editor");
    useCodingStore.getState().setText("xrp-1", "/main.py", "print(3)");
    const ev = new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true); // no browser "Save page" dialog
    await waitFor(() => expect(source.text("/main.py")).toBe("print(3)"));
  });

  it("toolbar: repo bar first, Save then Run last (#161)", () => {
    mount();
    const order = [screen.getByTestId("repo-bar"), screen.getByRole("button", { name: "Save" }), screen.getByRole("button", { name: "Run" })];
    expect(order[0].compareDocumentPosition(order[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(order[1].compareDocumentPosition(order[2]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(order[2].parentElement?.lastElementChild).toBe(order[2]);
  });
});

describe("CodingPanel read only (#131)", () => {
  beforeEach(() => {
    useCodingStore.setState({ robots: {} });
    mode = "browser";
    leaseReadOnly = false;
    sessionMock.info.mockClear();
  });

  it("disables Run, Save and the file tree, makes the editor read-only and talks to no session; controller again re-enables", async () => {
    // An open tab first (as controller), then the lease is lost.
    const view = mount();
    fireEvent.click(screen.getByText("open-main"));
    await screen.findByTestId("python-editor");
    sessionMock.info.mockClear();

    leaseReadOnly = true;
    view.rerender(
      <MemoryRouter>
        <CodingPanel robot={robot} />
      </MemoryRouter>,
    );
    expect(screen.getByRole("button", { name: "Run" })).toBeDisabled();
    expect(screen.getAllByText("Save")[0].closest("button")).toBeDisabled();
    expect(screen.getByTestId("python-editor")).toHaveAttribute("data-readonly", "true");
    expect(screen.getByText("open-main")).toHaveAttribute("data-readonly", "true");
    expect(sessionMock.info).not.toHaveBeenCalled();
    expect(sessionMock.stop).not.toHaveBeenCalled();

    leaseReadOnly = false;
    view.rerender(
      <MemoryRouter>
        <CodingPanel robot={robot} />
      </MemoryRouter>,
    );
    expect(screen.getByRole("button", { name: "Run" })).toBeEnabled();
    expect(screen.getByTestId("python-editor")).toHaveAttribute("data-readonly", "false");
    expect(screen.getByText("open-main")).toHaveAttribute("data-readonly", "false");
  });
});

describe("CodingPanel layout", () => {
  beforeEach(() => {
    useCodingStore.setState({ robots: {} });
    mode = "browser";
    localStorage.clear();
  });

  /** Makes `matchMedia` report a phone (max-width: 767px) or a laptop. */
  function mockPhone(phone: boolean) {
    window.matchMedia = ((query: string) => ({
      matches: query.includes("max-width: 767px") ? phone : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as never;
  }

  it("on a phone shows the laptop message with a link to Control instead of the editor", () => {
    mockPhone(true);
    mount();
    expect(screen.getByText("Code on your laptop")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Control" })).toHaveAttribute("href", "/robot/xrp-1/control");
    expect(screen.queryByTestId("console")).toBeNull();
    mockPhone(false);
  });

  it("dragging the tree splitter widens the tree and stores the width", () => {
    mockPhone(false);
    mount();
    const splitter = screen.getByRole("separator", { name: "Resize file tree" });
    const tree = splitter.previousElementSibling as HTMLElement;
    expect(tree.style.width).toBe("240px");
    fireEvent.pointerDown(splitter, { clientX: 240, pointerId: 1 });
    fireEvent.pointerMove(splitter, { clientX: 340, pointerId: 1 });
    fireEvent.pointerUp(splitter, { pointerId: 1 });
    expect(tree.style.width).toBe("340px");
    expect(localStorage.getItem("xrpcode.coding.treeWidth")).toBe("340");
  });

  it("clamps a stored tree width to 160-600 px", () => {
    mockPhone(false);
    localStorage.setItem("xrpcode.coding.treeWidth", "5000");
    mount();
    const tree = screen.getByRole("separator", { name: "Resize file tree" }).previousElementSibling as HTMLElement;
    expect(tree.style.width).toBe("600px");
  });

  it("ArrowDown on the console splitter makes the console 16 px smaller", () => {
    mockPhone(false);
    localStorage.setItem("xrpcode.coding.consoleHeight", "200");
    mount();
    const splitter = screen.getByRole("separator", { name: "Resize console" });
    const consoleBox = splitter.nextElementSibling as HTMLElement;
    expect(consoleBox.style.height).toBe("200px");
    fireEvent.keyDown(splitter, { key: "ArrowDown" });
    expect(consoleBox.style.height).toBe("184px");
  });
});

describe("CodingPanel start launcher (#156)", () => {
  // A fresh session per test: the panel checks each session only once.
  const freshRobot = (running = false) =>
    ({ slug: "xrp-1", robotId: null, session: { running, onConsole: () => () => undefined, info: vi.fn(async () => ({})), stop: vi.fn() }, summary: null, state: "connected" }) as never;
  const mountRobot = (r: never) =>
    render(
      <MemoryRouter>
        <CodingPanel robot={r} />
      </MemoryRouter>,
    );

  beforeEach(() => {
    useCodingStore.setState({ robots: {} });
    mode = "browser";
    leaseReadOnly = false;
    launcher.ensure.mockReset();
    launcher.ensure.mockResolvedValue({ changed: false, message: null });
  });

  it("checks once per session, again for a new session", async () => {
    const r = freshRobot();
    const view = mountRobot(r);
    await waitFor(() => expect(launcher.ensure).toHaveBeenCalledTimes(1));
    view.rerender(
      <MemoryRouter>
        <CodingPanel robot={r} />
      </MemoryRouter>,
    );
    view.unmount();
    mountRobot(r);
    await new Promise((res) => setTimeout(res, 20));
    expect(launcher.ensure).toHaveBeenCalledTimes(1);
    mountRobot(freshRobot());
    await waitFor(() => expect(launcher.ensure).toHaveBeenCalledTimes(2));
  });

  it("does not check while read-only or while a program runs", async () => {
    leaseReadOnly = true;
    mountRobot(freshRobot());
    mountRobot(freshRobot(true));
    await new Promise((res) => setTimeout(res, 20));
    expect(launcher.ensure).not.toHaveBeenCalled();
  });

  it("shows the notice and Got it hides it", async () => {
    launcher.ensure.mockResolvedValue({ changed: true, message: "This robot now runs /start.py when it turns on." });
    mountRobot(freshRobot());
    expect(await screen.findByText("This robot now runs /start.py when it turns on.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    expect(screen.queryByText("This robot now runs /start.py when it turns on.")).toBeNull();
  });

  it("shows nothing when the check fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    launcher.ensure.mockRejectedValue(new Error("busy"));
    mountRobot(freshRobot());
    await waitFor(() => expect(launcher.ensure).toHaveBeenCalled());
    expect(screen.queryByRole("status")).toBeNull();
    warn.mockRestore();
  });
});
