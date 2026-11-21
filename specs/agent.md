# Agent

Lets users work on their XRP with their own coding agent (**Codex** or **Claude Code**), running locally inside the XRPCode app with the user's own account. The agent can:

- edit the robot's program files (the Coding Panel's local workspace mirror, then upload),
- run and stop programs on the robot, read their output (this is how it "runs the robot"),
- read robot status and wiring notes,
- read and explain the XRPCode documentation and website features.

Official parity: this module replaces XRPWeb's "AI Buddy" (a Gemini chat in the IDE, `components/chat`, `utils/gemini-client.ts`). It covers AI Buddy's features (chat about the user's code, XRPLib and the curriculum, with the open file as context) and adds tools that act on the robot. Gemini is not offered.

Decisions (2026-11-20, issue #16):

- The app runs an **MCP server** (`http://127.0.0.1:47823/mcp`) with the XRP tools and docs tools. Users can attach their own terminal/IDE Codex or Claude Code to it.
- The website's `/(slug)/agent` subpage is a **chat panel** that drives an agent through the app:
  - **Codex** through `codex app-server` (JSON-RPC over stdio), signed in with the user's ChatGPT account or API key, using Codex's own login flow.
  - **Claude** through the Claude Agent SDK with the user's **Anthropic API key**. The chat panel never uses a Claude.ai subscription login (Anthropic does not allow third-party apps to offer it). Users who want their subscription use their own Claude Code CLI with the MCP server.
- The agent needs the app (browser-only mode shows "needs the app").
- Minimal robot rule (`specs/xrp-local.md`): tools answer from cached data where possible (status, console buffer); only file, run and exec tools talk to the robot.

## Relevant code

Local app (`app/xrpcode_app/agent/`):

- `app/xrpcode_app/agent/robots.py` (`resolve_robot`: robot argument → robot id)
- `app/xrpcode_app/agent/console_log.py` (`ConsoleLog`: recent console output per robot)
- `app/xrpcode_app/agent/docs_client.py` (`DocsClient`: fetch docs from the website)
- `app/xrpcode_app/agent/tools.py` (`XrpTools`: tool implementations, shared by MCP and the chat bridge)
- `app/xrpcode_app/agent/approvals.py` (`ApprovalBroker`)
- `app/xrpcode_app/agent/mcp_server.py` (`build_mcp_app`)
- `app/xrpcode_app/agent/instructions.md` (system instructions given to chat agents)
- `app/xrpcode_app/agent/events.py` (`AgentEvent` types)
- `app/xrpcode_app/agent/providers/base.py` (`AgentProvider` protocol)
- `app/xrpcode_app/agent/providers/codex.py` (`CodexProvider`, `CodexRpc`)
- `app/xrpcode_app/agent/providers/claude.py` (`ClaudeProvider`)
- `app/xrpcode_app/agent/secrets.py` (API key in the OS keychain)
- `app/xrpcode_app/agent/chats.py` (`ChatStore`, `Chat`)
- `app/xrpcode_app/agent/bridge.py` (`AgentBridge`: chats ↔ providers ↔ browser)
- `app/xrpcode_app/agent/integrations.py` (register the MCP server in the user's Codex / Claude Code CLI)
- `app/xrpcode_app/agent/api.py` (`build_router`)

Website (`web/src/agent/`):

- `web/src/agent/agent-client.ts` (`AgentClient` for `/api/agent`)
- `web/src/agent/AgentChat.tsx` (page component)
- `web/src/agent/ChatView.tsx` (messages, tool cards, approvals, input)
- `web/src/agent/ProviderSetup.tsx` (sign-in / API key)
- `web/src/agent/TerminalSetup.tsx` ("Use your own Codex / Claude Code")

Tests: `tests/app/agent/test_*.py`, `tests/web/agent/*.test.tsx`.

## Imports

- Connection (app side): `ConnectionManager.summaries()`, `.session(robot_id)`, `.add_listener()`; `RobotSession` (`info`, `refresh_info`, `exec`, `run`, `stop`, `list_dir`, `read_file`, `write_file`, `on_console`, `running`); `RobotBusyError`, `ConnectionError`; `parse_slug`, `is_valid_name` from `identity.py`; the `resolveSlug` rules (`specs/connection.md` → `identity.ts`).
- Coding Panel (app side): `WorkspaceManager.workspace(robot_id)`, `Workspace.status`, `.pull`, `.upload`, `WorkspaceManager.path(robot_id)`.
- Digital Twin: the `/lib/xrpcode/twin.json` format (`specs/digital-twin.md` → `twin-file.ts`), read as a file.
- Doc: `/docs/<page>.md`, `/llms.txt`, `/docs-index.json` on the website (`specs/doc.md`).
- App shell: `paths.data_dir()`, `paths.config_dir()`, `Settings`, `create_app` mounts `build_router` at `/api/agent` and `build_mcp_app` at `/mcp`; the `/mcp` security rule (`specs/app-shell.md` → `security.py`).
- Website: `useConnection()` (`mode`) from Connection, `CurrentRobot` from Site, `APP_BASE_URL`.
- External: `mcp>=2.3,<3` (`mcp.server.mcpserver.MCPServer`), `claude-agent-sdk>=0.2.186` (bundles the Claude Code CLI), `keyring`, `httpx`; the user's installed `codex` CLI (≥ 0.150; the app-server protocol is checked against `codex app-server generate-json-schema`).

## Implementations

### app/xrpcode_app/agent/robots.py

- `resolve_robot(manager, robot: str | None) -> str` (robot id):
  - `None`: the only connected robot; else `ToolError("Several robots are connected; pass robot=<name or slug>")` or `ToolError("No robot is connected")`.
  - A 16-hex id; a slug or bare name (the `resolveSlug` rules over `manager.summaries()`); exactly one match required, else `ToolError` listing the matches as `name-shortid`.
- `ToolError(Exception)`: its message is returned to the agent as the tool's error text.

### app/xrpcode_app/agent/console_log.py

- `class ConsoleLog`: one ring buffer per robot (64 KB), filled from `session.on_console` for every session the manager creates (subscribed through `manager.add_listener`; re-subscribed after transport switches, since the `ManagedSession` keeps its subscribers).
- `tail(robot_id, max_bytes) -> str` (decoded UTF-8 with replacement), `mark(robot_id) -> int` (current position), `since(robot_id, mark) -> str`.

### app/xrpcode_app/agent/docs_client.py

- `DocsClient(base="https://xrpcode.cornellcuprobotics.com", client: httpx.AsyncClient)`, in-memory cache 10 minutes per URL, timeout 10 s.
  - `index() -> str`: `GET /llms.txt`.
  - `read(path: str) -> str`: accepts `connection/index`, `/docs/connection`, `/docs/connection.md`, or a full URL on the site; fetches `/docs/<path>.md`; strips `#anchor`.
  - `search(query: str, limit: int = 8) -> list[{title, url, snippet}]`: downloads `GET /docs-index.json` (cached like other URLs) and searches it locally (the site is static, there is no search endpoint). Query split into lowercase words; score per page = Σ over words of 5 × hits in `title` + 3 × hits in `headings` + 1 × hits in `text` (case-insensitive substring counts); pages with score 0 dropped; sorted by score, then title. `snippet` = up to 200 characters of `text` around the first hit of the first matching word (whitespace collapsed). `url` is the entry's `.md` URL.

### app/xrpcode_app/agent/tools.py

- `class XrpTools(manager, workspaces, console_log, docs, approvals)`. Every method is `async`, takes JSON-serializable arguments and returns a JSON-serializable dict or string. Robot errors are turned into `ToolError` with a short explanation (busy → "A program is running on the robot. Call stop_program first, or wait.").
- Each tool has `kind`: `"read"` (no robot changes) or `"act"` (changes files on the robot or moves it). The list below is the complete tool set; the docstrings become the MCP tool descriptions.

| Tool | Kind | Arguments | Result |
|---|---|---|---|
| `list_robots` | read | – | `[{id, name, slug, model, transport, state, running}]` from `summaries()` (no robot traffic) |
| `robot_status` | read | `robot?`, `refresh=false` | summary + cached `info()` (`refresh_info()` only if `refresh`) + workspace path |
| `robot_wiring` | read | `robot?` | parsed `/lib/xrpcode/twin.json` (notes per connector, motors and ports), read once per session and cached; `{}` if missing |
| `list_robot_files` | read | `robot?`, `path="/"` | `DirEntry[]` from the robot |
| `read_robot_file` | read | `robot?`, `path` | text (≤ 256 KB; binary → error) |
| `workspace_status` | read | `robot?`, `refresh=false` | workspace path + `FileStatus[]` |
| `read_console` | read | `robot?`, `max_bytes=4000` | recent console text (`ConsoleLog.tail`) |
| `upload_files` | act | `robot?`, `paths?`, `force=false` | `SyncResult` (workspace → robot) |
| `pull_files` | act | `robot?`, `paths?` | `SyncResult` (robot → workspace; never overwrites local changes) |
| `write_robot_file` | act | `robot?`, `path`, `content` | writes directly on the robot (for users without a workspace); also updates the workspace copy and its base |
| `run_program` | act | `robot?`, `path`, `upload_first=true`, `wait_s=20` | see below |
| `stop_program` | act | `robot?` | `{stopped: true}` |
| `exec_python` | act | `robot?`, `code`, `timeout_s=10` | `ExecResult` of a short snippet in the raw REPL (for quick checks, e.g. reading a sensor) |
| `docs_index` | read | – | `/llms.txt` |
| `docs_search` | read | `query` | search results |
| `docs_read` | read | `path` | page markdown |

- `run_program`:
  1. If `upload_first`: `upload_files(robot)`; conflicts → `ToolError` naming the files.
  2. `mark = console_log.mark()`; start `session.run(path, ...)` as a background task (output goes to the console log through the normal console path).
  3. Wait until the program ends or `wait_s` (max 120) passes. Return `{finished: bool, output: console_log.since(mark)[-8000:], error: stderr or null}`. A program still running keeps running; the agent can call `read_console` and `stop_program`.
- `exec_python` refuses code longer than 4 KB and while a program runs.
- `stop_program` is always allowed without approval (it only makes the robot safer).
- Every `act` tool call passes through `approvals.check(call)` first (see below).

### app/xrpcode_app/agent/approvals.py

Robot actions physically move a robot, so chat-panel agents ask the user before each `act` tool (except `stop_program`).

- `class ApprovalBroker`
  - `current_chat: ContextVar[str | None]`: set by the MCP app from the request URL (`/mcp?chat=<chat id>`). `None` for external CLIs.
  - `async check(call: ToolCall) -> None`:
    - `current_chat` is `None` (an external Codex/Claude Code CLI): allowed; those CLIs show their own permission prompts.
    - The chat's policy is `"allow_robot_actions"` (the user chose "Allow robot actions for this chat"): allowed.
    - Otherwise: emits an `approval_request` event for that chat (`kind: "robot"`, summary like "Run /drive.py on alice-0c85e", detail = arguments) and waits for the user's decision (timeout 10 minutes → declined). Declined → `ToolError("The user declined this action.")`.
  - `resolve(request_id, decision: "accept" | "accept_for_chat" | "decline")`.

### app/xrpcode_app/agent/mcp_server.py

- `build_mcp_app(tools: XrpTools, approvals: ApprovalBroker) -> ASGIApp`:
  - `server = MCPServer("xrpcode", instructions=<short text: what the tools do, that workspace files live under ~/XRPCode/<slug>/ and must be uploaded with upload_files before run_program, and that the robot is slow so avoid polling>)`.
  - Registers every tool of the table with `@server.tool(name=..., description=<docstring>)` and typed parameters; tool annotations: `readOnlyHint` for `read` tools, `destructiveHint=false`, `openWorldHint` only for docs tools.
  - `server.streamable_http_app(streamable_http_path="/")`, wrapped by a small ASGI function that reads the `chat` query parameter into `approvals.current_chat` for the request.
- Mounted by App shell at `/mcp`. No token: the App shell's middleware allows `/mcp` only on `127.0.0.1`/`localhost` Host headers and refuses any request that carries an `Origin` header (web pages cannot reach it; local programs can, which they could already do through the serial port).

### app/xrpcode_app/agent/instructions.md

Appended to the provider's system/developer instructions for chat-panel agents (template variables in `{}`):

- You are helping a student program the XRP robot `{name}` (`{slug}`, model `{model}`) with MicroPython and XRPLib.
- Working directory = the robot's workspace mirror. Edit files there with your normal file tools, then call `upload_files`; use `run_program` to test; read `robot_wiring` before writing code that uses motors, servos or sensors; use `docs_search` / `docs_read` for XRPLib and XRPCode questions (cite the docs URL).
- The robot is slow and moves physically: keep programs bounded (timeouts, `stop` conditions), never loop on `read_console` faster than every 2 s, call `stop_program` if the robot behaves unexpectedly.
- Do not edit `/lib/XRPLib`, `/lib/ble`, `/lib/xrpcode` or `/boot.py`.
- Explain what you changed in plain language suitable for students.

### app/xrpcode_app/agent/events.py

- `AgentEvent` (JSON, `type` field), sent to the browser and stored in the chat log:
  - `{"type": "user", "text"}`
  - `{"type": "delta", "text"}` (streamed assistant text; not stored, the final `assistant` is)
  - `{"type": "assistant", "text"}`
  - `{"type": "tool", "id", "name", "input", "status": "running" | "done" | "error", "output"?}` (MCP tool calls and the provider's own tools: shell commands, file reads)
  - `{"type": "file_change", "id", "path", "diff", "status"}`
  - `{"type": "approval_request", "requestId", "kind": "robot" | "command" | "file", "summary", "detail"}` and `{"type": "approval_resolved", "requestId", "decision"}`
  - `{"type": "turn_end", "reason": "done" | "interrupted" | "error", "error"?}`
  - `{"type": "status", "provider", "ready": bool, "message"?}`
- `output` and `diff` are cut to 16 KB in events.

### app/xrpcode_app/agent/providers/base.py

- `class AgentProvider(Protocol)`:
  - `id: Literal["codex", "claude"]`, `label: str`.
  - `async status() -> ProviderStatus(installed: bool, signed_in: bool, account: str | None, message: str | None)`.
  - `async start_chat(chat: Chat, cwd: Path, instructions: str, mcp_url: str) -> str` (provider thread/session id).
  - `async send(chat: Chat, text: str, emit: Callable[[AgentEvent], None]) -> None` (returns when the turn ends; emits events meanwhile).
  - `async interrupt(chat: Chat) -> None`.
  - `async resolve_approval(request_id: str, decision: str) -> None` (for the provider's own command/file approvals).
  - `async close() -> None`.

### app/xrpcode_app/agent/providers/codex.py

- `class CodexRpc`: JSON-RPC 2.0 over the stdio of `codex app-server` (one JSON object per line).
  - `start(codex_path)`: spawns the process (`codex` found with `shutil.which`, or `Settings.codex_path`), sends `initialize {clientInfo: {name: "xrpcode", title: "XRPCode", version}}`, then the `initialized` notification.
  - `request(method, params) -> result` (id counter, futures, 60 s default timeout), `on_notification(cb)`, `on_server_request(cb)` (cb returns the response result), restarts the process once if it exits unexpectedly.
- `class CodexProvider(AgentProvider)`:
  - `status()`: not installed → `installed=False` with the message "Install Codex: npm install -g @openai/codex" (and a docs link). Else `account/read` → `signed_in` and the account label.
  - `login()`: `account/login/start {type: "chatgpt"}` → open the returned auth URL in the default browser; completion arrives as `account/login/completed` → emit `status`. (API-key sign-in: `account/login/start {type: "apiKey", apiKey}` from the setup form.)
  - `start_chat`: `thread/start {cwd, approvalPolicy: "on-request", sandbox: "workspace-write", developerInstructions: instructions, config: {"mcp_servers.xrpcode.url": mcp_url}}` → thread id.
  - `send`: `turn/start {threadId, input: [{type: "text", text}]}`, then maps notifications until `turn/completed`:
    - `item/agentMessage/delta` → `delta`; `item/completed` of an agent message → `assistant`.
    - `item/started` / `item/completed` of `commandExecution` → `tool` (name `shell`, input = command, output), of `fileChange` → `file_change`, of `mcpToolCall` → `tool`.
    - `turn/completed` → `turn_end` (`done`, or `interrupted` / `error` from its status).
    - `error` notifications → `turn_end` with `error`.
  - Server requests: `item/commandExecution/requestApproval` and `item/fileChange/requestApproval` → emit `approval_request` (`kind` `command` / `file`) and answer `{decision: "accept" | "acceptForSession" | "decline"}` when the user decides (`accept_for_chat` → `acceptForSession`). Approval requests for calls to the `xrpcode` MCP server are answered `accept` automatically (`ApprovalBroker` asks the user itself). Other server requests → JSON-RPC error "not supported".
  - `interrupt`: `turn/interrupt {threadId, turnId}`.
  - Exact field names follow the protocol schema of the pinned Codex version; `tests/app/agent/test_codex_schema.py` checks the methods and fields used here against `codex app-server generate-json-schema` output when `codex` is installed.

### app/xrpcode_app/agent/providers/claude.py

- `class ClaudeProvider(AgentProvider)` using `claude_agent_sdk.ClaudeSDKClient`, one client per chat.
  - `status()`: `installed=True` (the SDK wheel bundles the CLI); `signed_in` = an API key is stored (`secrets.get_api_key()`).
  - `start_chat` builds `ClaudeAgentOptions(cwd=cwd, system_prompt={"type": "preset", "preset": "claude_code", "append": instructions}, mcp_servers={"xrpcode": {"type": "http", "url": mcp_url}}, allowed_tools=["mcp__xrpcode"], permission_mode="default", can_use_tool=self._can_use_tool, include_partial_messages=True, env={"ANTHROPIC_API_KEY": key, "CLAUDE_CONFIG_DIR": str(data_dir() / "agent" / "claude-config")})`, then `connect()`. Returns the SDK session id.
    - `CLAUDE_CONFIG_DIR` points to an app-private folder so the bundled CLI never picks up the user's own Claude.ai login; only the API key is used.
    - `allowed_tools=["mcp__xrpcode"]` pre-allows the XRP tools in Claude (the `ApprovalBroker` asks for `act` tools instead, so the user sees one prompt, not two).
  - `_can_use_tool(name, input, ctx)`: for Claude's own tools that need permission (Bash, Write, Edit, …): emit `approval_request` (`kind` `command` for Bash, `file` for edits, with the command or path and a diff preview) and return `PermissionResultAllow()` / `PermissionResultDeny(message="The user declined.")` on the user's decision. `accept_for_chat` adds the tool name to the chat's allowed set.
  - `send`: `client.query(text)`, then iterates `client.receive_response()`: stream events with text deltas → `delta`; `AssistantMessage` `TextBlock` → `assistant`; `ToolUseBlock` → `tool` running; `ToolResultBlock` (in the following user message) → `tool` done/error; `ResultMessage` → `turn_end` (`error` when `is_error`).
  - `interrupt`: `client.interrupt()`. `close`: `client.disconnect()`.
  - Missing API key → `start_chat` raises `ProviderNotReady("Add your Anthropic API key")`.

### app/xrpcode_app/agent/secrets.py

- `get_api_key() -> str | None`, `set_api_key(key: str)`, `delete_api_key()`: `keyring` service `"XRPCode"`, username `"anthropic_api_key"`. The key is never logged, never sent to the browser (status shows only `sk-ant-…` + last 4 characters), never written to settings files.
- `async validate_api_key(key) -> bool`: `GET https://api.anthropic.com/v1/models` with `x-api-key` and `anthropic-version: 2023-06-01`; `200` → valid.

### app/xrpcode_app/agent/chats.py

- `@dataclass Chat(id: str, robot_id: str, provider: str, title: str, created: float, provider_session: str | None, policy: Literal["ask", "allow_robot_actions"] = "ask", allowed_tools: set[str] = set())`.
- `class ChatStore(root = data_dir() / "agent" / "chats")`: `create(robot_id, provider) -> Chat`, `list(robot_id) -> list[Chat]` (newest first), `get(id)`, `append(id, event)` (JSONL `<id>.jsonl`, events except `delta`), `history(id) -> list[AgentEvent]`, `delete(id)`, `rename(id, title)`. The title defaults to the first 60 characters of the first user message.
- Restarting the app keeps chat history; a provider session that cannot be resumed starts a new provider thread with a short summary line "Earlier messages are shown above but the agent no longer remembers them".

### app/xrpcode_app/agent/bridge.py

- `class AgentBridge(store: ChatStore, providers: dict[str, AgentProvider], tools: XrpTools, approvals: ApprovalBroker, workspaces: WorkspaceManager, manager: ConnectionManager)`:
  - `async send(chat_id, text)`: rejects if a turn is running in that chat (`409`). Starts the provider chat lazily: `cwd = workspaces.path(robot_id)` (created if missing), `instructions` = `instructions.md` filled with the robot's name/slug/model, `mcp_url = "http://127.0.0.1:47823/mcp?chat=" + chat_id`. Emits the `user` event, then runs `provider.send` in a task. Every event is stored and broadcast to the chat's WebSocket subscribers.
  - `interrupt(chat_id)`, `resolve(request_id, decision)` (routes to `ApprovalBroker` or the provider that issued it), `subscribe(chat_id, ws)`.
  - One running turn per chat; several chats may run at once (e.g. one per robot).
  - `close()`: interrupts running turns and closes providers (App shell shutdown).

### app/xrpcode_app/agent/integrations.py

"Use your own Codex / Claude Code" (terminal or IDE) with the MCP server.

- `MCP_URL = "http://127.0.0.1:47823/mcp"`.
- `async status() -> {codex: {installed, registered}, claude: {installed, registered}}`: `codex mcp list` / `claude mcp list` output contains `xrpcode` and `MCP_URL`.
- `async register(cli: "codex" | "claude") -> None`: runs `codex mcp add xrpcode --url <MCP_URL>` or `claude mcp add --transport http --scope user xrpcode <MCP_URL>` (`asyncio.create_subprocess_exec`, no shell, 30 s timeout). `unregister(cli)`: `codex mcp remove xrpcode` / `claude mcp remove --scope user xrpcode`.
- `commands() -> {codex: str, claude: str}`: the same commands as text, shown for users who prefer to run them themselves.

### app/xrpcode_app/agent/api.py

- `build_router(bridge, providers, integrations) -> APIRouter`, mounted at `/api/agent`. Errors as `{code, message}` (`409` turn running, `404` unknown chat, `412` provider not ready).
  - `GET /providers` → `[{id, label, installed, signedIn, account, message}]`.
  - `POST /providers/codex/login` → `{authUrl}` (also opened by the app); body `{apiKey}` for API-key sign-in.
  - `POST /providers/claude/api-key` `{apiKey}` → validates and stores (`400` invalid); `DELETE /providers/claude/api-key`.
  - `GET /chats?robotId=` → `Chat[]`; `POST /chats` `{robotId, provider}` → `Chat`; `GET /chats/{id}` → `{chat, events}`; `PATCH /chats/{id}` `{title?, policy?}`; `DELETE /chats/{id}`.
  - `POST /chats/{id}/messages` `{text}` → `202`; `POST /chats/{id}/interrupt` → `204`.
  - `POST /approvals/{requestId}` `{decision}` → `204`.
  - `WS /chats/{id}/events` → `AgentEvent` JSON (first message: the events of a turn still in progress, so a reloaded page catches up).
  - `GET /integrations` → status + commands; `POST /integrations/{cli}/register`, `POST /integrations/{cli}/unregister`.

### web/src/agent/agent-client.ts

- `class AgentClient(base = APP_BASE_URL)`: typed wrappers for every route above; `subscribe(chatId, cb) -> () => void` with reconnect every 2 s.

### web/src/agent/AgentChat.tsx

- `<AgentChat robot: CurrentRobot>` (rendered by Site only in app mode).
- Left column (collapsible on phones): provider selector (Codex / Claude, with readiness), the robot's chat list (New chat, rename, delete).
- Main: `<ProviderSetup>` when the selected provider is not ready; else `<ChatView>`.
- Footer link: `<TerminalSetup>` ("Use your own Codex or Claude Code in a terminal").
- Without a robot id (never connected): "Connect the robot once to start a chat" (chats are per robot).

### web/src/agent/ChatView.tsx

- Messages: user bubbles; assistant text rendered as markdown (`react-markdown` + GFM, code blocks highlighted, links to `/docs` open in a new tab); `delta` text appended live.
- Tool cards (collapsed by default): name, short input, status spinner/check/error, output in a scroll box. `file_change` cards show the diff (unified, with "Open in editor" → `/(slug)/code?open=/<path>`).
- Approval cards: summary, details, **Allow**, **Allow for this chat**, **Decline**. While one is pending, the input box shows "Waiting for your approval".
- Input: multiline textarea, Enter sends (Shift+Enter newline); **Stop** while a turn runs (→ interrupt). A robot **Stop** is always available in the Site top bar.
- Chat settings menu: "Ask before robot actions" (default) / "Allow robot actions for this chat" (`policy`).

### web/src/agent/ProviderSetup.tsx

- Codex: not installed → install command and docs link, **Check again**; installed, not signed in → **Sign in with ChatGPT** (calls login; the app opens the browser) and "Use an API key instead" (form). Shows the account when signed in.
- Claude: explains that the chat panel needs an Anthropic API key (billed by Anthropic to the user) and that Claude Pro/Max subscribers can instead use their own Claude Code in a terminal (`<TerminalSetup>`). API key field (password input), **Save** → validation error or success.

### web/src/agent/TerminalSetup.tsx

- For each CLI: installed/registered status, **Add XRPCode to Codex** / **Add XRPCode to Claude Code** (register), **Remove**, and the copyable command. Notes that the app must be running while the CLI uses the tools, and that the workspace folder is `~/XRPCode/<slug>/` (copy button), so the user can `cd` there before starting the CLI.

## Tests

### tests/app/agent/test_robots.py

- `resolve_robot` with one connected robot and `None`; with two → error listing both; by id, slug, bare name; ambiguous name → error.

### tests/app/agent/test_docs_client.py (`httpx.MockTransport`)

- `search` on a fixture `docs-index.json`: a title hit outranks a body-only hit; score-0 pages are dropped; `limit` is respected; the snippet contains the hit and is ≤ 200 characters; the index is fetched once within the cache window. `read("connection/index")`, `read("/docs/connection")` and a full URL all fetch `/docs/connection.md`.

### tests/app/agent/test_tools.py (Connection's FakeRobot, a `tmp_path` workspace, mocked `DocsClient`)

- `list_robots` and `robot_status` cause no robot traffic (FakeRobot records no commands) unless `refresh=true`.
- `run_program` uploads changed workspace files first, returns the output of a 3-line program with `finished: true`; a `while True` program returns `finished: false` after `wait_s`, and `stop_program` then stops it.
- `read_robot_file` while a program runs → `ToolError` mentioning `stop_program`.
- `exec_python` over 4 KB → `ToolError`.
- `robot_wiring` reads `twin.json` once and caches it.

### tests/app/agent/test_approvals.py

- With no chat context, `act` tools run without a request. In a chat with policy `ask`, an `approval_request` event is emitted and the tool waits; `accept` runs it, `decline` raises `ToolError`; `accept_for_chat` sets the policy so the next call needs no approval. `stop_program` never asks. Timeout → declined (fake clock).

### tests/app/agent/test_mcp_server.py

- Using the `mcp` client over the streamable HTTP app (in-process ASGI transport): `tools/list` returns every tool of the table with `readOnlyHint` on read tools; calling `list_robots` works; calling `run_program` with `?chat=<id>` emits an approval request.

### tests/app/agent/test_codex_provider.py (fake app-server: a Python script speaking JSON-RPC over stdio)

- `initialize` is sent first; `thread/start` carries `cwd`, `developerInstructions` and the `mcp_servers.xrpcode.url` config; deltas, command items, file changes and `turn/completed` map to the documented events; a command approval request produces an `approval_request` and the response `{decision: "accept"}` after resolution; `acceptForSession` for `accept_for_chat`; an `xrpcode` MCP approval is auto-accepted; `interrupt` sends `turn/interrupt`.

### tests/app/agent/test_codex_schema.py (skipped when `codex` is not installed)

- Every method name and request field used by `CodexProvider` exists in the generated schema.

### tests/app/agent/test_claude_provider.py (`ClaudeSDKClient` mocked)

- Options contain the API key and an app-private `CLAUDE_CONFIG_DIR`, the MCP server URL with the chat id, and `allowed_tools=["mcp__xrpcode"]`; no key → `ProviderNotReady`; SDK messages map to the documented events; `_can_use_tool` waits for the user's decision.

### tests/app/agent/test_secrets.py and test_chats.py

- `keyring` mocked: set/get/delete; the key never appears in logs or in `GET /providers`.
- Chat history round trip (deltas not stored), list order, default title.

### tests/app/agent/test_integrations.py

- With `create_subprocess_exec` mocked: the exact register/unregister argument lists for both CLIs; `status` parses `mcp list` output.

### tests/app/agent/test_api.py

- Every route's shape; a second message while a turn runs → `409`; the events WebSocket replays the current turn to a late subscriber.

### tests/web/agent/agent-chat.test.tsx (mocked `AgentClient`)

- Not-ready providers show `ProviderSetup`; deltas render live and are replaced by the final message; approval buttons call `resolve` with the right decision; Stop calls `interrupt`; a `file_change` card links to the Code subpage with `?open=`.
