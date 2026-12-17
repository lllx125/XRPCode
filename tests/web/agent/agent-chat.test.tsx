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
  updateChat: vi.fn(),
  subscribe: vi.fn(),
  install: vi.fn(),
  login: vi.fn(),
  cancelLogin: vi.fn(),
  saveClaudeKey: vi.fn(),
  deleteClaudeKey: vi.fn(),
}));
vi.mock("@/agent/agent-client", () => ({ agentClient: client }));

import { AgentChat } from "@/agent/AgentChat";
import { AgentSidebar } from "@/agent/AgentSidebar";
import { readLastChat, writeLastChat } from "@/agent/last-chat";

const robot = { slug: "bot", robotId: "r1", summary: null, session: null, state: {} } as never;
const chat = { id: "c1", robotId: "r1", provider: "codex", title: "T", created: 1, providerSession: null, policy: "ask", allowedTools: [] };
const base = { installed: false, version: null, needsUpdate: false, canInstall: true, installing: false, installError: null, signedIn: false, account: null, loginPending: false, message: null };
const ready = [
  { ...base, id: "codex", label: "Codex", installed: true, version: "0.130.0", signedIn: true, account: "me@x.org" },
  { ...base, id: "claude", label: "Claude", installed: true, canInstall: false },
  { ...base, id: "antigravity", label: "Antigravity" },
];
const notReady = (over: object) => [{ ...ready[0], signedIn: false, account: null, ...over }, ready[1], ready[2]];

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
    client.providers.mockResolvedValue(notReady({}));
    mount();
    expect(await screen.findByText("Sign in with ChatGPT")).toBeTruthy();
    expect(screen.queryByText(/terminal/i)).toBeNull();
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
    const older0 = await screen.findByText("Older");
    await waitFor(() => expect(client.subscribe).toHaveBeenCalledWith("c0", expect.any(Function), expect.any(Function)));
    expect(older0.closest("button")!.getAttribute("aria-current")).toBe("true");
    fireEvent.click(screen.getByText("T"));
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

describe("ProviderSetup", () => {
  it("shows three cards with status chips", async () => {
    client.providers.mockResolvedValue(notReady({ needsUpdate: true }));
    mount();
    expect(await screen.findByText("Update needed")).toBeTruthy();
    expect(screen.getByText("Antigravity")).toBeTruthy();
    expect(screen.getAllByText("Not set up").length).toBeGreaterThan(0);
    expect(document.querySelectorAll("[data-logo]").length).toBeGreaterThanOrEqual(3);
  });

  it("Install calls install and shows the spinner while installing", async () => {
    client.providers.mockResolvedValue(notReady({ installed: false }));
    client.install.mockResolvedValue(undefined);
    mount();
    fireEvent.click(await screen.findByText("Install Codex"));
    expect(client.install).toHaveBeenCalledWith("codex");
    client.providers.mockResolvedValue(notReady({ installed: false, installing: true }));
    expect(await screen.findByText("Downloading Codex…", {}, { timeout: 4000 })).toBeTruthy();
  });

  it("Codex sign-in shows the user code and opens the verification URL", async () => {
    client.providers.mockResolvedValue(notReady({}));
    const win = { location: { href: "" }, close: vi.fn() };
    const open = vi.spyOn(window, "open").mockReturnValue(win as never);
    client.login.mockResolvedValue({ verificationUrl: "https://auth.openai.com/device", userCode: "ABCD-1234" });
    mount();
    fireEvent.click(await screen.findByText("Sign in with ChatGPT"));
    expect(open).toHaveBeenCalledWith("", "_blank");
    expect(await screen.findByText("ABCD-1234")).toBeTruthy();
    expect(win.location.href).toBe("https://auth.openai.com/device");
    expect(client.login).toHaveBeenCalledWith("codex");
    open.mockRestore();
  });

  it("Claude Save calls the API-key route", async () => {
    client.providers.mockResolvedValue(notReady({}));
    client.saveClaudeKey.mockResolvedValue(undefined);
    mount();
    fireEvent.click(await screen.findByRole("button", { name: /Claude/ }));
    fireEvent.change(await screen.findByLabelText("Anthropic API key"), { target: { value: " sk-ant-x " } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(client.saveClaudeKey).toHaveBeenCalledWith("sk-ant-x"));
  });

  it("a ready provider offers Start chatting", async () => {
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    fireEvent.click(await screen.findByText("Start chatting"));
    await waitFor(() => expect(client.subscribe).toHaveBeenCalled());
  });
});

// #175: sidebar = Settings, New chat (default agent + menu), divider, history.
describe("Agent sidebar", () => {
  const twoReady = [ready[0], { ...ready[1], signedIn: true, account: "key" }, ready[2]];

  it("has no provider selector; New chat uses the first ready agent and closes setup", async () => {
    client.chats.mockResolvedValue([]);
    client.createChat.mockResolvedValue({ ...chat, id: "c2" });
    mount();
    expect(screen.queryByRole("group", { name: "Provider" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    expect(await screen.findByText("Connect an AI agent")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    await waitFor(() => expect(client.createChat).toHaveBeenCalledWith("r1", "codex"));
    await waitFor(() => expect(screen.queryByText("Connect an AI agent")).toBeNull());
    expect(localStorage.getItem("xrpcode.agent.lastProvider")).toBe("codex");
  });

  it("with two ready agents the chevron menu picks one, and it becomes the default", async () => {
    client.providers.mockResolvedValue(twoReady);
    client.chats.mockResolvedValue([]);
    client.createChat.mockResolvedValue({ ...chat, id: "c3", provider: "claude" });
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "New chat with…" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Claude/ }));
    await waitFor(() => expect(client.createChat).toHaveBeenCalledWith("r1", "claude"));
    expect(localStorage.getItem("xrpcode.agent.lastProvider")).toBe("claude");
  });

  it("New chat is disabled when no agent is ready", async () => {
    client.providers.mockResolvedValue(notReady({}));
    mount();
    await screen.findByText("Sign in with ChatGPT");
    expect((screen.getByRole("button", { name: "New chat" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

// #174: current Chrome's scrollIntoView returns a Promise; the chat view must not return it from an effect.
describe("ChatView unmount", () => {
  it("does not crash when scrollIntoView returns a Promise", async () => {
    const orig = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = (() => Promise.resolve()) as never;
    try {
      const r = mount();
      await waitFor(() => expect(client.subscribe).toHaveBeenCalled());
      expect(() => r.unmount()).not.toThrow();
    } finally {
      Element.prototype.scrollIntoView = orig;
    }
  });
});

// #192: sending the first message in a New chat updates its row in the list without reloading.
describe("New chat title update (#192)", () => {
  it("updates a 'New chat' row to the first message's first words on send", async () => {
    client.chats.mockResolvedValue([]);
    client.createChat.mockResolvedValue({ ...chat, id: "c2", title: "New chat" });
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "New chat" }));
    await waitFor(() => expect(client.subscribe).toHaveBeenCalledWith("c2", expect.any(Function), expect.any(Function)));
    const row = () => screen.getByRole("button", { current: true });
    expect(row().textContent).toBe("New chat");

    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "  Drive   forward   10 cm  " } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(client.send).toHaveBeenCalledWith("c2", "Drive   forward   10 cm"));
    await waitFor(() => expect(row().textContent).toBe("Drive forward 10 cm"));

    // Subsequent messages do not overwrite the title.
    act(() => emit({ type: "user", text: "Second message" }));
    expect(row().textContent).toBe("Drive forward 10 cm");
  });
});

// #178: selecting an agent card in Settings sets it as default for New chat and shows a "Default" badge.
describe("Agent Settings default (#178)", () => {
  const twoReady = [ready[0], { ...ready[1], signedIn: true, account: "key" }, ready[2]];

  it("selecting a ready card in Settings marks it Default and makes New chat use it", async () => {
    client.providers.mockResolvedValue(twoReady);
    client.chats.mockResolvedValue([]);
    client.createChat.mockResolvedValue({ ...chat, id: "c4", provider: "claude" });
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    const claudeCard = await screen.findByRole("button", { name: /Claude/ });
    fireEvent.click(claudeCard);
    expect(localStorage.getItem("xrpcode.agent.lastProvider")).toBe("claude");
    expect(claudeCard.textContent).toContain("Default");
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    await waitFor(() => expect(client.createChat).toHaveBeenCalledWith("r1", "claude"));
  });

  it("selecting an unready card writes lastProvider and shows Default while New chat falls back", async () => {
    client.providers.mockResolvedValue(twoReady);
    client.chats.mockResolvedValue([]);
    client.createChat.mockResolvedValue({ ...chat, id: "c5", provider: "codex" });
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    const agyCard = await screen.findByRole("button", { name: /Antigravity/ });
    fireEvent.click(agyCard);
    expect(localStorage.getItem("xrpcode.agent.lastProvider")).toBe("antigravity");
    expect(agyCard.textContent).toContain("Default");
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    await waitFor(() => expect(client.createChat).toHaveBeenCalledWith("r1", "codex"));
  });
});
