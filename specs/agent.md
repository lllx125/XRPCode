# Agent

Lets users work on their XRP with their own coding agent (**Codex** or **Claude Code**), running locally inside the xrpVibe app with the user's own account. The agent can:

- edit the robot's program files (the Coding Panel's local workspace mirror, then upload),
- run and stop programs on the robot, read their output (this is how it "runs the robot"),
- read robot status and wiring notes,
- read and explain the XRPCode documentation and website features.

Official parity: this module replaces XRPWeb's "AI Buddy" (a Gemini chat in the IDE, `components/chat`, `utils/gemini-client.ts`). It covers AI Buddy's features (chat about the user's code, XRPLib and the curriculum, with the open file as context) and adds tools that act on the robot. Gemini is not offered.

Decisions (2026-11-20, issue #16):

- The app runs an **MCP server** (`http://127.0.0.1:27823/mcp`) with the XRP tools and docs tools. Users can attach their own terminal/IDE Codex or Claude Code to it.
- The website's `/(slug)/agent` subpage is a **chat panel** that drives an agent through the app:
  - **Codex** through `codex app-server` (JSON-RPC over stdio), signed in with the user's ChatGPT account or API key, using Codex's own login flow.
  - **Claude** through the Claude Agent SDK (TypeScript) with the user's **Anthropic API key**. The chat panel never uses a Claude.ai subscription login (Anthropic does not allow third-party apps to offer it). Users who want their subscription use their own Claude Code CLI with the MCP server.
- The agent needs the app (browser-only mode shows "needs the app").
- Minimal robot rule (`specs/xrp-local.md`): tools answer from cached data where possible (status, console buffer); only file, run and exec tools talk to the robot.

## Relevant code

Shared (`@xrpcode/core`):

- `core/src/agent/types.ts` (`AgentEvent`, `Chat`, `ProviderInfo` types, used by the app and the website)

Local app (`app/src/agent/`, TypeScript):

- `app/src/agent/index.ts` (`createAgent`: builds everything below for App shell)
- `app/src/agent/robots.ts` (`resolveRobot`, `ToolError`)
- `app/src/agent/console-log.ts` (`ConsoleLog`: recent console output per robot)
- `app/src/agent/docs-client.ts` (`DocsClient`: fetch docs from the website)
- `app/src/agent/tools.ts` (`XrpTools`: tool table and implementations, shared by MCP and the chat bridge)
- `app/src/agent/approvals.ts` (`ApprovalBroker`)
- `app/src/agent/mcp-server.ts` (`createMcpHandler`)
- `app/src/agent/instructions.md` (system instructions given to chat agents; bundled as text)
- `app/src/agent/providers/base.ts` (`AgentProvider` interface, `ProviderNotReady`)
- `app/src/agent/providers/codex.ts` (`CodexProvider`, `CodexRpc`)
- `app/src/agent/providers/claude.ts` (`ClaudeProvider`)
- `app/src/agent/spawn-cli.ts` (`findCli`, `spawnCli`: run a user-installed CLI on Windows and macOS)
- `app/src/agent/secrets.ts` (API key with Electron `safeStorage`)
- `app/src/agent/chats.ts` (`ChatStore`)
- `app/src/agent/bridge.ts` (`AgentBridge`: chats ↔ providers ↔ browser)
- `app/src/agent/integrations.ts` (register the MCP server in the user's Codex / Claude Code CLI)
- `app/src/agent/api.ts` (`agentRoutes`)

Website (`web/src/agent/`):

- `web/src/agent/agent-client.ts` (`AgentClient` for `/api/agent`)
- `web/src/agent/AgentChat.tsx` (page component)
- `web/src/agent/AgentSidebar.tsx` (agent panel next to any subpage, issue #75)
- `web/src/agent/last-chat.ts` (the last opened chat per robot)
- `web/src/agent/ChatView.tsx` (messages, tool cards, approvals, input)
- `web/src/agent/ProviderSetup.tsx` (sign-in / API key)
- `web/src/agent/TerminalSetup.tsx` ("Use your own Codex / Claude Code")

Tests: `tests/app/agent/*.test.ts` (Vitest `app` project), `tests/web/agent/*.test.tsx`.

## Imports

- Connection (app side, `app/src/connection/manager.ts`): `ConnectionManager.summaries()`, `.session(robotId)`, `.addListener()`, `.onSession()`; `ManagedSession`.
- Connection (`@xrpcode/core`): `RobotSession` (`info`, `refreshInfo`, `exec`, `run`, `stop`, `listDir`, `readFile`, `onConsole`, `running`), `ExecResult`, `DirEntry`, `RobotError`, `RobotBusyError`, `resolveSlug`, `formatSlug`, `SYSTEM_PATHS`; Coding Panel's `FileStatus`, `SyncResult` (`core/src/workspace/types.ts`).
- Coding Panel (app side, `app/src/workspace/manager.ts`): `WorkspaceManager.workspace(robotId)`, `Workspace.status`, `.pull`, `.upload`, `WorkspaceManager.path(robotId)`.
- Digital Twin: `parseTwin` rules and the `/lib/xrpcode/twin.json` format (`specs/digital-twin.md` → `twin-file.ts`), read as a file (the app re-implements only the JSON parse; unknown fields are passed through).
- Doc: `/docs/<page>.md`, `/llms.txt`, `/docs-index.json` on the website (`specs/doc.md`).
- App shell: `dataDir()`, `Settings` (`codexPath`), `readJsonFile` / `writeJsonFile`, `HttpError`; App shell registers `routes` at `/api/agent` and hands `/mcp` to `mcpHandler`; the `/mcp` security rule (`specs/app-shell.md` → `security.ts`).
- Website: `useConnection()` (`mode`), `appRequest`, `appSocket` from Connection, `CurrentRobot` from Site.
- External: `@modelcontextprotocol/sdk` (1.x; `McpServer`, `StreamableHTTPServerTransport`), `@anthropic-ai/claude-agent-sdk` (bundles the Claude Code CLI), `zod` (tool schemas), `cross-spawn`; the user's installed `codex` CLI (≥ 0.150; the app-server protocol is checked against `codex app-server generate-json-schema`).

## Implementations

### app/src/agent/index.ts

- `createAgent({manager, workspaces, settings}) -> {routes: FastifyPluginAsync; mcpHandler(req, res, parsedBody): Promise<void>; close(): Promise<void>}`: builds `ConsoleLog(manager)`, `DocsClient()`, `ApprovalBroker()`, `XrpTools(...)`, `createMcpHandler(tools, approvals)`, the providers (`codex`, `claude`), `ChatStore()`, `AgentBridge(...)`, `Integrations()`, and `agentRoutes(...)`. `close()` = `bridge.close()`.

### app/src/agent/robots.ts

- `class ToolError extends Error`: its message is returned to the agent as the tool's error text (`isError: true`).
- `resolveRobot(manager, robot?: string): string` (robot id):
  - Missing: the only connected robot; else `ToolError("Several robots are connected; pass robot=<name or slug>")` or `ToolError("No robot is connected")`.
  - A 16-hex id; otherwise `resolveSlug(robot, manager.summaries())` (Connection's rules, slug or bare name); exactly one match required, else `ToolError` listing the matches as `name-shortid`.

### app/src/agent/console-log.ts

- `class ConsoleLog(manager)`: one ring buffer per robot (64 KB), filled from `session.onConsole` for every `ManagedSession` (subscribed once through `manager.onSession`; the `ManagedSession` keeps its subscribers across transport switches).
- `tail(robotId, maxBytes): string` (decoded UTF-8 with replacement), `mark(robotId): number` (total bytes received so far), `since(robotId, mark): string`.

### app/src/agent/docs-client.ts

- `class DocsClient(base = "https://xrpcode.cornellcuprobotics.com", fetchImpl = fetch)`, in-memory cache 10 minutes per URL, timeout 10 s (`AbortSignal.timeout`).
  - `index(): Promise<string>`: `GET /llms.txt`.
  - `read(path: string): Promise<string>`: accepts `connection/index`, `/docs/connection`, `/docs/connection.md`, or a full URL on the site; fetches `/docs/<path>.md`; strips `#anchor`.
  - `search(query: string, limit = 8): Promise<{title, url, snippet}[]>`: downloads `GET /docs-index.json` (cached like other URLs) and searches it locally (the site is static, there is no search endpoint). Query split into lowercase words; score per page = Σ over words of 5 × hits in `title` + 3 × hits in `headings` + 1 × hits in `text` (case-insensitive substring counts); pages with score 0 dropped; sorted by score, then title. `snippet` = up to 200 characters of `text` around the first hit of the first matching word (whitespace collapsed). `url` is the entry's `.md` URL.

### app/src/agent/tools.ts

- `class XrpTools(manager, workspaces, consoleLog, docs, approvals)`.
  - `TOOLS: ToolDef[]` where `ToolDef = {name; kind: "read" | "act"; description; input: ZodRawShape; handler(args, ctx: {chatId: string | null}): Promise<unknown>}`. Results are JSON-serializable (returned to MCP as one text content block with the JSON, or the string itself).
  - Robot errors are turned into `ToolError` with a short explanation (busy → "A program is running on the robot. Call stop_program first, or wait.").
- `kind`: `"read"` (no robot changes) or `"act"` (changes files on the robot or moves it). The table is the complete tool set; descriptions become the MCP tool descriptions. Every robot has a workspace in the app (Coding Panel creates it on first connect), so there is no tool that writes robot files directly: agents edit the workspace and call `upload_files`.

| Tool | Kind | Arguments | Result |
|---|---|---|---|
| `list_robots` | read | – | `[{id, name, slug, model, transport, state, running}]` from `summaries()` (no robot traffic) |
| `robot_status` | read | `robot?`, `refresh=false` | summary + cached `info()` (`refreshInfo()` only if `refresh`) + workspace path |
| `robot_wiring` | read | `robot?` | parsed `/lib/xrpcode/twin.json` (notes per connector, motors and ports), read once per session and cached; `{}` if missing |
| `list_robot_files` | read | `robot?`, `path="/"` | `DirEntry[]` from the robot |
| `read_robot_file` | read | `robot?`, `path` | text (≤ 256 KB; binary → error) |
| `workspace_status` | read | `robot?`, `refresh=false` | `{path, syncRoot, syncDir, files: FileStatus[]}` (linked folder, its sync root and the absolute sync directory) |
| `read_console` | read | `robot?`, `max_bytes=4000` | recent console text (`ConsoleLog.tail`) |
| `upload_files` | act | `robot?`, `paths?`, `force=false` | `SyncResult` (workspace → robot) |
| `pull_files` | act | `robot?`, `paths?` | `SyncResult` (robot → workspace; never overwrites local changes) |
| `run_program` | act | `robot?`, `path`, `upload_first=true`, `wait_s=20` | see below |
| `stop_program` | act | `robot?` | `{stopped: true}` |
| `exec_python` | act | `robot?`, `code`, `timeout_s=10` | `ExecResult` of a short snippet in the raw REPL (for quick checks, e.g. reading a sensor) |
| `docs_index` | read | – | `/llms.txt` |
| `docs_search` | read | `query` | search results |
| `docs_read` | read | `path` | page markdown |

- `run_program`:
  1. If `upload_first`: `upload_files(robot)`; conflicts → `ToolError` naming the files.
  2. `mark = consoleLog.mark(robotId)`; start `session.run(path, () => {})` without awaiting (output reaches the console log through `onConsole`).
  3. Wait until the run promise settles or `wait_s` (max 120) passes. Return `{finished: boolean, output: consoleLog.since(mark).slice(-8000), error: stderr || null}`. A program still running keeps running; the agent can call `read_console` and `stop_program`.
- `exec_python` refuses code longer than 4 KB and while a program runs.
- `stop_program` is always allowed without approval (it only makes the robot safer).
- Every other `act` tool call passes through `approvals.check(ctx.chatId, call)` first (see below).

### app/src/agent/approvals.ts

Robot actions physically move a robot, so chat-panel agents ask the user before each `act` tool (except `stop_program`).

- `class ApprovalBroker`
  - `check(chatId: string | null, call: {name; args}): Promise<void>`:
    - `chatId` is `null` (an external Codex/Claude Code CLI, no `?chat=`): allowed; those CLIs show their own permission prompts.
    - The chat's policy is `"allow_robot_actions"` (the user chose "Allow robot actions for this chat"): allowed.
    - Otherwise: emits an `approval_request` event for that chat (`kind: "robot"`, summary like "Run /drive.py on alice-0c85e", detail = arguments) through `onRequest` and waits for the user's decision (timeout 10 minutes → declined). Declined → `ToolError("The user declined this action.")`.
  - `resolve(requestId, decision: "accept" | "accept_for_chat" | "decline")`: `accept_for_chat` also sets the chat's policy (through `ChatStore.update`).
  - `onRequest(cb)`: the bridge stores and broadcasts the event.

### app/src/agent/mcp-server.ts

- `createMcpHandler(tools: XrpTools, approvals) -> (req, res, parsedBody) => Promise<void>`: **stateless** Streamable HTTP. For each request:
  - `chatId` = the `chat` query parameter of `req.url` (or `null`).
  - `server = new McpServer({name: "xrpcode", version}, {instructions: <short text: what the tools do, that the robot's files live in the sync directory of the linked project folder (see `workspace_status`: only files under `syncRoot` are synced; dot files, `README.md`, `AGENTS.md`, `CLAUDE.md` and `.xrpignore` patterns never are) and must be uploaded with upload_files before run_program, and that the robot is slow so avoid polling>})`; every tool of `TOOLS` registered with `server.registerTool(name, {description, inputSchema, annotations: {readOnlyHint: kind === "read", destructiveHint: false, openWorldHint: name.startsWith("docs_")}}, args => handler(args, {chatId}))`; a `ToolError` becomes `{isError: true, content: [{type: "text", text: message}]}`.
  - `transport = new StreamableHTTPServerTransport({sessionIdGenerator: undefined})`, `server.connect(transport)`, `transport.handleRequest(req, res, parsedBody)`; both are closed when `res` closes. Building a server per request is cheap (no I/O) and gives each request its chat id without shared state.
- No token: App shell's security hook allows `/mcp` only with a `127.0.0.1`/`localhost` Host header and refuses any request that carries an `Origin` header (web pages cannot reach it; local programs can, which they could already do through the serial port).

### app/src/agent/instructions.md

Appended to the provider's system/developer instructions for chat-panel agents (template variables in `{}`):

- You are helping a student program the XRP robot `{name}` (`{slug}`, model `{model}`) with MicroPython and XRPLib.
- Working directory = the robot's linked project folder (often a Git repo; follow its own `AGENTS.md` / `CLAUDE.md`). Only files under `{syncRoot}/` are the robot's files (`{syncRoot}/start.py` is the robot's `/start.py`, the program that runs when the robot turns on; `/main.py` is a fixed launcher owned by XRPCode, never edit it); keep robot code there. Edit files with your normal file tools, then call `upload_files`; use `run_program` to test; read `robot_wiring` before writing code that uses motors, servos or sensors; use `docs_search` / `docs_read` for XRPLib and XRPCode questions (cite the docs URL).
- The robot is slow and moves physically: keep programs bounded (timeouts, `stop` conditions), never loop on `read_console` faster than every 2 s, call `stop_program` if the robot behaves unexpectedly.
- Do not edit {systemPaths} (filled from `SYSTEM_PATHS`).
- Explain what you changed in plain language suitable for students.

### core/src/agent/types.ts

- `type AgentEvent` (JSON, `type` field), sent to the browser and stored in the chat log:
  - `{type: "user", text}`
  - `{type: "delta", text}` (streamed assistant text; not stored, the final `assistant` is)
  - `{type: "assistant", text}`
  - `{type: "tool", id, name, input, status: "running" | "done" | "error", output?}` (MCP tool calls and the provider's own tools: shell commands, file reads)
  - `{type: "file_change", id, path, diff, status}`
  - `{type: "approval_request", requestId, kind: "robot" | "command" | "file", summary, detail}` and `{type: "approval_resolved", requestId, decision}`
  - `{type: "turn_end", reason: "done" | "interrupted" | "error", error?}`
  - `{type: "status", provider, ready: boolean, message?}`
- `output` and `diff` are cut to 16 KB in events.
- `interface ProviderInfo { id: "codex" | "claude"; label: string; installed: boolean; signedIn: boolean; account: string | null; message: string | null }` (the `GET /providers` items).
- `interface Chat { id: string; robotId: string; provider: "codex" | "claude"; title: string; created: number; providerSession: string | null; policy: "ask" | "allow_robot_actions"; allowedTools: string[] }`.

### app/src/agent/providers/base.ts

- `interface AgentProvider`:
  - `id: "codex" | "claude"`, `label: string`.
  - `status(): Promise<{installed: boolean; signedIn: boolean; account: string | null; message: string | null}>`.
  - `startChat(chat, cwd: string, instructions: string, mcpUrl: string): Promise<string>` (provider thread/session id).
  - `send(chat, text, emit: (e: AgentEvent) => void): Promise<void>` (resolves when the turn ends; emits events meanwhile).
  - `interrupt(chat): Promise<void>`.
  - `resolveApproval(requestId, decision): Promise<void>` (for the provider's own command/file approvals).
  - `close(): Promise<void>`.
- `class ProviderNotReady extends HttpError` (`412 provider_not_ready`).

### app/src/agent/spawn-cli.ts

- `findCli(name: "codex" | "claude", override?: string | null): Promise<string | null>`: `override` if it exists; else a search of `PATH` (with `PATHEXT` on Windows: `.cmd`, `.exe`). Electron apps started from the Dock on macOS get a minimal `PATH`, so on macOS the login shell's `PATH` is read once (`$SHELL -ilc 'echo $PATH'`, 5 s timeout) and used for every search and spawn.
- `spawnCli(path, args, opts)`: `cross-spawn` (handles Windows `.cmd` shims without `shell: true` and with correct quoting), with that `PATH`.

### app/src/agent/providers/codex.ts

- `class CodexRpc`: JSON-RPC 2.0 over the stdio of `codex app-server` (one JSON object per line, `readline`).
  - `start(codexPath)`: spawns the process with `spawnCli` (path from `findCli("codex", settings.codexPath)`), sends `initialize {clientInfo: {name: "xrpcode", title: "XRPCode", version}}`, then the `initialized` notification.
  - `request(method, params): Promise<result>` (id counter, pending map, 60 s default timeout), `onNotification(cb)`, `onServerRequest(cb)` (cb returns the response result); restarts the process once if it exits unexpectedly.
- `class CodexProvider implements AgentProvider`:
  - `status()`: not installed → `installed: false` with the message "Install Codex: npm install -g @openai/codex" (and a docs link). Else `account/read` → `signedIn` and the account label.
  - `login({apiKey?})`: `account/login/start {type: "chatgpt"}` → open the returned auth URL with Electron `shell.openExternal`; completion arrives as `account/login/completed` → emit `status`. API-key sign-in: `account/login/start {type: "apiKey", apiKey}` from the setup form.
  - `startChat`: `thread/start {cwd, approvalPolicy: "on-request", sandbox: "workspace-write", developerInstructions: instructions, config: {"mcp_servers.xrpcode.url": mcpUrl}}` → thread id.
  - `send`: `turn/start {threadId, input: [{type: "text", text}]}`, then maps notifications until `turn/completed`:
    - `item/agentMessage/delta` → `delta`; `item/completed` of an agent message → `assistant`.
    - `item/started` / `item/completed` of `commandExecution` → `tool` (name `shell`, input = command, output), of `fileChange` → `file_change`, of `mcpToolCall` → `tool`.
    - `turn/completed` → `turn_end` (`done`, or `interrupted` / `error` from its status).
    - `error` notifications → `turn_end` with `error`.
  - Server requests: `item/commandExecution/requestApproval` and `item/fileChange/requestApproval` → emit `approval_request` (`kind` `command` / `file`) and answer `{decision: "accept" | "acceptForSession" | "decline"}` when the user decides (`accept_for_chat` → `acceptForSession`). Approval requests for calls to the `xrpcode` MCP server are answered `accept` automatically (`ApprovalBroker` asks the user itself). Other server requests → JSON-RPC error "not supported".
  - `interrupt`: `turn/interrupt {threadId, turnId}`.
  - Exact field names follow the protocol schema of the pinned Codex version; `tests/app/agent/codex-schema.test.ts` checks the methods and fields used here against `codex app-server generate-json-schema` output when `codex` is installed.

### app/src/agent/providers/claude.ts

- `class ClaudeProvider implements AgentProvider` using `query()` from `@anthropic-ai/claude-agent-sdk`, one `query` per turn. The default `deps.query` loads the SDK with a dynamic `import()` on first use (#166): the SDK is ESM-only and external to the CommonJS bundle, so a static (value) import compiles to `require()` and the app fails to start; only `import type` may be static:
  - `status()`: `installed: true` (the SDK bundles the CLI); `signedIn` = an API key is stored (`secrets.getApiKey()`).
  - `startChat`: no process yet; returns `""` (the SDK session id is learned from the first turn's init message and stored as `chat.providerSession`).
  - `send(chat, text, emit)`: `query({prompt: text, options})` with `options = {cwd, resume: chat.providerSession || undefined, abortController, settingSources: ["project"] (loads the repo's `CLAUDE.md` and `.claude/` settings; user settings stay out), systemPrompt: {type: "preset", preset: "claude_code", append: instructions}, mcpServers: {xrpcode: {type: "http", url: mcpUrl}}, allowedTools: ["mcp__xrpcode"], permissionMode: "default", canUseTool, includePartialMessages: true, env: {PATH, ANTHROPIC_API_KEY: key, CLAUDE_CONFIG_DIR: dataDir() + "/agent/claude-config"}}`; iterates the messages:
    - `system` init → store `session_id` as `chat.providerSession`; `stream_event` text deltas → `delta`; `assistant` text blocks → `assistant`, `tool_use` blocks → `tool` running; `tool_result` blocks (in the following `user` message) → `tool` done/error; `result` → `turn_end` (`error` when `is_error`).
    - `CLAUDE_CONFIG_DIR` points to an app-private folder so the bundled CLI never picks up the user's own Claude.ai login; only the API key is used.
    - `allowedTools: ["mcp__xrpcode"]` pre-allows the XRP tools in Claude (the `ApprovalBroker` asks for `act` tools instead, so the user sees one prompt, not two).
    - The SDK runs its bundled CLI with a JavaScript runtime. In the packaged app there may be no system Node, so the runtime is Electron itself in Node mode (`process.execPath` with `ELECTRON_RUN_AS_NODE=1` in `env`), and the CLI files are unpacked from the asar (App shell's `asarUnpack` adds the SDK folder). The first implementation step verifies this in a packaged build; if the SDK's options cannot select that runtime, record a `Bug` issue.
  - `canUseTool(toolName, input)`: for Claude's own tools that need permission (Bash, Write, Edit, …): if `toolName` is in `chat.allowedTools` → allow; else emit `approval_request` (`kind` `command` for Bash, `file` for edits, with the command or path and a diff preview) and return `{behavior: "allow", updatedInput: input}` or `{behavior: "deny", message: "The user declined."}` on the user's decision. `accept_for_chat` adds the tool name to `chat.allowedTools`.
  - `interrupt`: `abortController.abort()` of the running turn (emits `turn_end` `interrupted`). `close`: aborts running turns.
  - Missing API key → `send` throws `ProviderNotReady("Add your Anthropic API key")`.
  - A `resume` that fails (session files gone) starts a new session with the short note "Earlier messages are shown above but the agent no longer remembers them" (see `chats.ts`).

### app/src/agent/secrets.ts

- `getApiKey(): Promise<string | null>`, `setApiKey(key)`, `deleteApiKey()`: the key is encrypted with Electron `safeStorage.encryptString` (macOS Keychain, Windows DPAPI) and stored in `dataDir()/agent/anthropic-key.bin` (`writeFileAtomic`). If `safeStorage.isEncryptionAvailable()` is false, `setApiKey` throws `HttpError(412, "secure_storage_unavailable")`. The key is never logged, never sent to the browser (status shows only `sk-ant-…` + last 4 characters), never written to settings files.
- `validateApiKey(key): Promise<boolean>`: `GET https://api.anthropic.com/v1/models` with `x-api-key` and `anthropic-version: 2023-06-01`; `200` → valid.

### app/src/agent/chats.ts

- `class ChatStore(root = dataDir() + "/agent/chats")`: chat metadata in `root/chats.json` (`readJsonFile` / `writeJsonFile`), events in `root/<id>.jsonl` (`fs.appendFile`, one event per line, events except `delta`).
  - `create(robotId, provider) -> Chat`, `list(robotId) -> Chat[]` (newest first), `get(id)`, `update(id, patch)`, `append(id, event)`, `history(id) -> AgentEvent[]`, `delete(id)`. The title defaults to the first 60 characters of the first user message. Unknown chat → `HttpError(404, "unknown_chat")`.
- Restarting the app keeps chat history; a provider session that cannot be resumed starts a new provider thread and shows the note above.

### app/src/agent/bridge.ts

- `class AgentBridge(store, providers: Record<string, AgentProvider>, tools, approvals, workspaces, manager)`:
  - `send(chatId, text)`: rejects if a turn is running in that chat (`HttpError(409, "turn_running")`). Starts the provider chat lazily: `cwd = await workspaces.path(robotId)` (the linked project folder, i.e. the repo root, so the repo's own `AGENTS.md` / `CLAUDE.md` apply; the default folder is created if missing), `instructions` = `instructions.md` filled with the robot's name/slug/model, `SYSTEM_PATHS` and the sync root (from `await workspaces.info(robotId)`: "only files under `<syncRoot>/` are the robot's files"), `mcpUrl = "http://127.0.0.1:27823/mcp?chat=" + chatId`. Emits the `user` event, then runs `provider.send` without awaiting. Every event is stored and broadcast to the chat's WebSocket subscribers.
  - `interrupt(chatId)`, `resolve(requestId, decision)` (routes to `ApprovalBroker` or the provider that issued it), `subscribe(chatId, socket)`.
  - One running turn per chat; several chats may run at once (e.g. one per robot).
  - `close()`: interrupts running turns and closes providers (App shell shutdown).

### app/src/agent/integrations.ts

"Use your own Codex / Claude Code" (terminal or IDE) with the MCP server.

- `MCP_URL = "http://127.0.0.1:27823/mcp"`.
- `status(): Promise<{codex: {installed, registered}, claude: {installed, registered}}>`: `codex mcp list` / `claude mcp list` output contains `xrpcode` and `MCP_URL`.
- `register(cli: "codex" | "claude")`: runs `codex mcp add xrpcode --url <MCP_URL>` or `claude mcp add --transport http --scope user xrpcode <MCP_URL>` (`spawnCli`, no shell, 30 s timeout). `unregister(cli)`: `codex mcp remove xrpcode` / `claude mcp remove --scope user xrpcode`.
- `commands() -> {codex: string, claude: string}`: the same commands as text, shown for users who prefer to run them themselves.

### app/src/agent/api.ts

- `agentRoutes(bridge, providers, integrations): FastifyPluginAsync`, registered at `/api/agent`. Errors go through App shell's error handler as `{code, message}` (`409 turn_running`, `404 unknown_chat`, `412 provider_not_ready`).
  - `GET /providers` → `[{id, label, installed, signedIn, account, message}]`.
  - `POST /providers/codex/login` → `{authUrl}` (also opened by the app); body `{apiKey}` for API-key sign-in.
  - `POST /providers/claude/api-key` `{apiKey}` → validates and stores (`400 invalid_api_key`); `DELETE /providers/claude/api-key`.
  - `GET /chats?robotId=` → `Chat[]`; `POST /chats` `{robotId, provider}` → `Chat`; `GET /chats/:id` → `{chat, events}`; `PATCH /chats/:id` `{title?, policy?}`; `DELETE /chats/:id`.
  - `POST /chats/:id/messages` `{text}` → `202`; `POST /chats/:id/interrupt` → `204`.
  - `POST /approvals/:requestId` `{decision}` → `204`.
  - `GET /chats/:id/events` (WebSocket) → `AgentEvent` JSON (first messages: the events of a turn still in progress, so a reloaded page catches up).
  - `GET /integrations` → status + commands; `POST /integrations/:cli/register`, `POST /integrations/:cli/unregister`.

### web/src/agent/agent-client.ts

- `class AgentClient`: typed wrappers for every route above through Connection's `appRequest` (errors arrive as `RobotError` with the route's `code`); `subscribe(chatId, cb) -> () => void` with `appSocket("/api/agent/chats/{id}/events")` (reconnects every 2 s). Event and chat types come from `core/src/agent/types.ts`.

### web/src/agent/AgentChat.tsx

- `<AgentChat robot: CurrentRobot>` (rendered by Site only in app mode).
- Left column (collapsible on phones): provider selector (Codex / Claude, with readiness), the robot's chat list (New chat, rename, delete).
- Main: `<ProviderSetup>` when the selected provider is not ready; else `<ChatView>`.
- Footer link: `<TerminalSetup>` ("Use your own Codex or Claude Code in a terminal").
- Without a robot id (never connected): "Connect the robot once to start a chat" (chats are per robot).
- The selected chat is remembered per robot with `writeLastChat(robotId, chatId)`; on load the selected chat is `readLastChat(robotId)` when it is still in the list, else the newest chat.

### web/src/agent/last-chat.ts

- `readLastChat(robotId): string | null` / `writeLastChat(robotId, chatId | null)`: `localStorage["xrpcode.agent.lastChat." + robotId]` (storage errors ignored). Shared by the Agent tab and the sidebar, so both show the same chat.

### web/src/agent/AgentSidebar.tsx

- `<AgentSidebar robot: CurrentRobot onClose()>` (decision 2026-12-03, issue #75): a narrow agent panel the robot shell shows next to any subpage except Agent, on laptops in app mode only (never on phones: phones only drive and run programs).
- Header: "Agent", the chat's title, **Open full screen** (link to `subpageHref(slug, "agent")`, `Maximize2` icon), close button (`aria-label="Close agent sidebar"`) → `onClose`.
- Body: `<ChatView slug chatId>` for the **last opened chat only** (`readLastChat(robotId)` if `agentClient.chats(robotId)` still lists it, else the newest chat; no chat list or provider selector). No chat (or no robot id): "No chat yet." with a link "Start one in the Agent tab" to the Agent subpage.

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

- For each CLI: installed/registered status, **Add XRPCode to Codex** / **Add XRPCode to Claude Code** (register), **Remove**, and the copyable command. Notes that the app must be running while the CLI uses the tools, and the robot's linked project folder (`workspaceClient.info(robotId).path`, copy button), so the user can `cd` there before starting the CLI.

## Tests

### tests/app/agent/bundle-esm.test.ts

- #166: runs the app's esbuild `build` command into a temp file; the bundle contains `import("@anthropic-ai/claude-agent-sdk")` and no `require("@anthropic-ai/claude-agent-sdk")`.
- #168: the same bundle loads `pino` with `require("pino")` and does not inline thread-stream (no `thread-stream/lib/worker` path).

All app tests run in the Vitest `app` project with `electron` mocked (`safeStorage`, `shell`).

### tests/app/agent/robots.test.ts

- `resolveRobot` with one connected robot and no argument; with two → error listing both; by id, slug, bare name; ambiguous name → error.

### tests/app/agent/docs-client.test.ts (mocked `fetch`)

- `search` on a fixture `docs-index.json`: a title hit outranks a body-only hit; score-0 pages are dropped; `limit` is respected; the snippet contains the hit and is ≤ 200 characters; the index is fetched once within the cache window. `read("connection/index")`, `read("/docs/connection")` and a full URL all fetch `/docs/connection.md`.

### tests/app/agent/tools.test.ts (Connection's FakeRobot behind a `ManagedSession`, a temp workspace, mocked `DocsClient`)

- `list_robots` and `robot_status` cause no robot traffic (`fake.commands` stays empty) unless `refresh=true`.
- `run_program` uploads changed workspace files first, returns the output of a 3-line program with `finished: true`; a `while True` program returns `finished: false` after `wait_s`, and `stop_program` then stops it.
- `read_robot_file` while a program runs → `ToolError` mentioning `stop_program`.
- `exec_python` over 4 KB → `ToolError`.
- `robot_wiring` reads `twin.json` once and caches it.
- There is no `write_robot_file` tool.

### tests/app/agent/approvals.test.ts

- With no chat id, `act` tools run without a request. In a chat with policy `ask`, an `approval_request` event is emitted and the tool waits; `accept` runs it, `decline` throws `ToolError`; `accept_for_chat` sets the policy so the next call needs no approval. `stop_program` never asks. Timeout → declined (fake timers).

### tests/app/agent/mcp-server.test.ts

- With the MCP SDK `Client` and `StreamableHTTPClientTransport` against the handler mounted on a real Fastify instance on a random port: `tools/list` returns every tool of the table with `readOnlyHint` on read tools; calling `list_robots` works; calling `run_program` with `?chat=<id>` emits an approval request; a `ToolError` comes back as `isError: true`.

### tests/app/agent/codex-provider.test.ts (fake app-server: a Node script speaking JSON-RPC over stdio)

- `initialize` is sent first; `thread/start` carries `cwd`, `developerInstructions` and the `mcp_servers.xrpcode.url` config; deltas, command items, file changes and `turn/completed` map to the documented events; a command approval request produces an `approval_request` and the response `{decision: "accept"}` after resolution; `acceptForSession` for `accept_for_chat`; an `xrpcode` MCP approval is auto-accepted; `interrupt` sends `turn/interrupt`.

### tests/app/agent/codex-schema.test.ts (skipped when `codex` is not installed)

- Every method name and request field used by `CodexProvider` exists in the generated schema.

### tests/app/agent/claude-provider.test.ts (`query` mocked with a scripted message stream)

- Options contain the API key and an app-private `CLAUDE_CONFIG_DIR`, the MCP server URL with the chat id, `allowedTools: ["mcp__xrpcode"]`, and `resume` with the stored session id on the second turn; no key → `ProviderNotReady`; SDK messages map to the documented events; `canUseTool` waits for the user's decision; `interrupt` aborts the controller.

### tests/app/agent/secrets.test.ts and chats.test.ts

- `safeStorage` mocked: set/get/delete; unavailable encryption → `412`; the key never appears in logs or in `GET /providers`.
- Chat history round trip (deltas not stored), list order, default title, `update` of `policy`.

### tests/app/agent/spawn-cli.test.ts and integrations.test.ts

- `findCli` finds a `.cmd` on a Windows-style `PATH` with `PATHEXT` (mocked fs and platform) and uses the override first.
- With `spawnCli` mocked: the exact register/unregister argument lists for both CLIs; `status` parses `mcp list` output.

### tests/app/agent/api.test.ts (`fastify.inject`)

- Every route's shape; a second message while a turn runs → `409`; the events WebSocket replays the current turn to a late subscriber.

### tests/web/agent/agent-chat.test.tsx (mocked `AgentClient`)

- The chat stored by `writeLastChat` is selected on load when still listed; choosing another chat stores it.
- `AgentSidebar`: shows `ChatView` for the stored last chat, falls back to the newest chat, shows "No chat yet." with a link to `/robot/<slug>/agent` when there is none, and the close button calls `onClose`.
- Not-ready providers show `ProviderSetup`; deltas render live and are replaced by the final message; approval buttons call `resolve` with the right decision; Stop calls `interrupt`; a `file_change` card links to the Code subpage with `?open=`.

## Implementation notes (as built)

- Bundling: `app/package.json` build adds `--loader:.md=text` (for `instructions.md`) and `--external:@anthropic-ai/claude-agent-sdk`. Tests importing the bridge mock `instructions.md`.
- `ApprovalBroker.onRequest` also emits `approval_resolved` once the user answers; `ConsoleLog` subscribes to both `onConsole` and `onRunOutput` (run output is not on `onConsole`).
- `AgentProvider` has `onStatus(cb)` for readiness changes (Codex `account/login/completed`); `login` is on `CodexProvider` only. Concurrent sends to a running chat fail with 409 `turn_running`.
- The bridge and tools code against local port types for `ConnectionManager` / `WorkspaceManager`, not the concrete classes.
- `core` adds `cutEventText(text)`; `ChatDetail`, `IntegrationsInfo` (with `commands`, `mcpUrl`) and `ApprovalDecision` are exported from `core/src/agent/types.ts`.
- Web: `web/src/agent/agent-client.ts` (`agentClient`), `AgentChat`, `ChatView`, `ProviderSetup`, `TerminalSetup`; `remark-gfm` added to `web/package.json`. Codex `file_change` paths are passed unchanged to `?open=`.
