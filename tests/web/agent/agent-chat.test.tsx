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
