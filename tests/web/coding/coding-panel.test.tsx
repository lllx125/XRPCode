// CodingPanel with the editors, console and sibling modules mocked: tests the wiring only.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useCodingStore } from "@/coding/store";
import { MemorySource } from "./memory-source";

const source = new MemorySource({ "/main.py": "print(1)" });
let mode = "browser";

vi.mock("@/connection/react", () => ({ useConnection: () => ({ mode }) }));
vi.mock("@/robot-setup/PowerDialogs", () => ({ PowerDialogs: () => null }));
vi.mock("@/robot-setup/power", () => ({ checkPower: async () => "ok" }));
vi.mock("@/coding/file-source", async (orig) => ({ ...(await orig<object>()), fileSourceFor: () => source }));
vi.mock("@/coding/PythonEditor", () => ({ default: (p: { text: string }) => <pre data-testid="python-editor">{p.text}</pre> }));
vi.mock("@/coding/BlocklyEditor", () => ({ default: () => <div data-testid="blockly-editor" /> }));
vi.mock("@/coding/ConflictDialog", () => ({ ConflictDialog: () => null }));
vi.mock("@/coding/monaco/setup", () => ({ monaco: {}, ensureMonacoInitialized: async () => undefined }));
vi.mock("@/coding/Console", () => ({ Console: () => <div data-testid="console" /> }));
vi.mock("@/coding/blockly/plugins", () => ({ pluginManagerFor: () => ({ check: async () => undefined }) }));
vi.mock("@/coding/FileTree", () => ({
  FileTree: (p: { onOpen: (path: string) => void }) => <button onClick={() => p.onOpen("/main.py")}>open-main</button>,
}));

import { CodingPanel } from "@/coding/CodingPanel";

const robot = { slug: "xrp-1", robotId: null, session: { running: false, onConsole: () => () => undefined, info: async () => ({}), stop: vi.fn() }, summary: null, state: "connected" } as never;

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

  it("shows the File menu items", () => {
    mount();
    fireEvent.click(screen.getByText("File"));
    for (const name of ["New File…", "Upload Files…", "Back up to ZIP…", "Restore from ZIP…"]) {
      expect(screen.getByRole("menuitem", { name })).toBeInTheDocument();
    }
  });

  it("saves the active tab", async () => {
    mount();
    fireEvent.click(screen.getByText("open-main"));
    await screen.findByTestId("python-editor");
    useCodingStore.getState().setText("xrp-1", "/main.py", "print(2)");
    fireEvent.click(screen.getAllByText("Save")[0]);
    await waitFor(() => expect(source.text("/main.py")).toBe("print(2)"));
  });
});
