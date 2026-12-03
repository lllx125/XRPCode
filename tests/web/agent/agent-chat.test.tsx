// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import type { AgentEvent } from "@xrpcode/core";

// Fake client: tests push events through `emit`.
let emit: (e: AgentEvent) => void = () => {};
const client = vi.hoisted(() => ({
  providers: vi.fn(),
  chats: vi.fn(),
  chat: vi.fn(),
  createChat: vi.fn(),
  deleteChat: vi.fn(),
  send: vi.fn(),
  interrupt: vi.fn(),
  resolve: vi.fn(),
  integrations: vi.fn(),
  subscribe: vi.fn(),
  codexLogin: vi.fn(),
  saveClaudeKey: vi.fn(),
  setIntegration: vi.fn(),
}));
vi.mock("@/agent/agent-client", () => ({ agentClient: client }));

import { AgentChat } from "@/agent/AgentChat";
import { AgentSidebar } from "@/agent/AgentSidebar";
import { readLastChat, writeLastChat } from "@/agent/last-chat";

const robot = { slug: "bot", robotId: "r1", summary: null, session: null, state: {} } as never;
const chat = { id: "c1", robotId: "r1", provider: "codex", title: "T", created: 1, providerSession: null, policy: "ask", allowedTools: [] };
const ready = [{ id: "codex", label: "Codex", installed: true, signedIn: true, account: null, message: null }];

function mount() {
  return render(
    <MemoryRouter>
      <AgentChat robot={robot} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  client.providers.mockResolvedValue(ready);
  client.chats.mockResolvedValue([chat]);
  client.chat.mockResolvedValue({ chat, events: [] });
  client.integrations.mockResolvedValue({ codex: { installed: true, registered: false }, claude: { installed: false, registered: false }, commands: { codex: "c1", claude: "c2" }, mcpUrl: "u" });
  client.send.mockResolvedValue(undefined);
  client.interrupt.mockResolvedValue(undefined);
  client.resolve.mockResolvedValue(undefined);
  client.subscribe.mockImplementation((_id: string, cb: (e: AgentEvent) => void) => {
    emit = cb;
    return () => {};
  });
});

describe("AgentChat", () => {
  it("shows setup when the provider is not signed in", async () => {
    client.providers.mockResolvedValue([{ ...ready[0], signedIn: false }]);
    mount();
    expect(await screen.findByText("Sign in to Codex")).toBeTruthy();
  });

  it("streams deltas and replaces them with the final message", async () => {
    mount();
    await waitFor(() => expect(client.subscribe).toHaveBeenCalled());
    act(() => emit({ type: "delta", text: "par" }));
    expect(screen.getByText("par")).toBeTruthy();
    act(() => emit({ type: "assistant", text: "final answer" }));
    expect(screen.queryByText("par")).toBeNull();
    expect(screen.getByText("final answer")).toBeTruthy();
  });

  it("resolves approvals and stops a running turn", async () => {
    mount();
    await waitFor(() => expect(client.subscribe).toHaveBeenCalled());
    act(() => emit({ type: "user", text: "go" }));
    act(() => emit({ type: "approval_request", requestId: "q1", kind: "robot", summary: "Run program", detail: "" }));
    fireEvent.click(screen.getByText("Allow for this chat"));
    expect(client.resolve).toHaveBeenCalledWith("q1", "accept_for_chat");
    fireEvent.click(screen.getByText("Stop"));
    expect(client.interrupt).toHaveBeenCalledWith("c1");
  });

  it("links file changes to the Code subpage", async () => {
    mount();
    await waitFor(() => expect(client.subscribe).toHaveBeenCalled());
    act(() => emit({ type: "file_change", id: "f1", path: "main.py", diff: "+x", status: "done" }));
    const a = screen.getByText("main.py").closest("a")!;
    expect(a.getAttribute("href")).toContain("?open=main.py");
  });
});

describe("last opened chat", () => {
  const older = { ...chat, id: "c0", title: "Older" };

  it("AgentChat reopens the stored chat and stores the one chosen", async () => {
    client.chats.mockResolvedValue([chat, older]);
    client.chat.mockImplementation(async (id: string) => ({ chat: id === "c0" ? older : chat, events: [] }));
    writeLastChat("r1", "c0");
    mount();
    const picker = (await screen.findByLabelText("Chat")) as HTMLSelectElement;
    await waitFor(() => expect(picker.value).toBe("c0"));
    fireEvent.change(picker, { target: { value: "c1" } });
    await waitFor(() => expect(readLastChat("r1")).toBe("c1"));
  });

  function mountSidebar(onClose = vi.fn()) {
    render(
      <MemoryRouter>
        <AgentSidebar robot={robot} onClose={onClose} />
      </MemoryRouter>,
    );
    return onClose;
  }

  it("the sidebar shows the stored chat, else the newest", async () => {
    client.chats.mockResolvedValue([chat, older]);
    writeLastChat("r1", "c0");
    mountSidebar();
    expect(await screen.findByText("Older")).toBeTruthy();
    await waitFor(() => expect(client.subscribe).toHaveBeenCalledWith("c0", expect.any(Function), expect.any(Function)));
  });

  it("the sidebar falls back to the newest chat", async () => {
    client.chats.mockResolvedValue([chat, older]);
    writeLastChat("r1", "gone");
    mountSidebar();
    expect(await screen.findByText("T")).toBeTruthy();
  });

  it("the sidebar without chats links to the Agent tab and closes", async () => {
    client.chats.mockResolvedValue([]);
    const onClose = mountSidebar();
    const link = await screen.findByRole("link", { name: "Start one in the Agent tab" });
    expect(link.getAttribute("href")).toBe("/robot/bot/agent");
    fireEvent.click(screen.getByLabelText("Close agent sidebar"));
    expect(onClose).toHaveBeenCalled();
  });
});
