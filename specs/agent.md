# Agent

Lets users work on their XRP with their own coding agent (**Codex**, **Claude Code** or **Google Antigravity**), running locally inside the xrpVibe app with the user's own account. The agent can:

- edit the robot's program files (the Coding Panel's local workspace mirror, then upload),
- run and stop programs on the robot, read their output (this is how it "runs the robot"),
- read robot status and wiring notes,
- read and explain the XRPCode documentation and website features.

Official parity: this module replaces XRPWeb's "AI Buddy" (a Gemini chat in the IDE, `components/chat`, `utils/gemini-client.ts`). It covers AI Buddy's features (chat about the user's code, XRPLib and the curriculum, with the open file as context) and adds tools that act on the robot. Gemini models are available through Antigravity (#171).

Decisions (2026-11-20, issue #16):

- The app runs an **MCP server** (`http://127.0.0.1:27823/mcp`) with the XRP tools and docs tools. Every in-app chat hands this server to its agent itself (per thread/session), so users never register MCP by hand (#173: the former "Use your own Codex / Claude Code in a terminal" setup and `integrations.ts` are removed).
- The website's `/(slug)/agent` subpage is a **chat panel** that drives an agent through the app:
  - **Codex** through `codex app-server` (JSON-RPC over stdio), signed in with the user's ChatGPT account or API key, using Codex's own login flow.
  - **Claude** through the Claude Agent SDK (TypeScript) with the user's **Anthropic API key**. The chat panel never uses a Claude.ai subscription login (Anthropic does not allow third-party apps to offer it).
  - **Antigravity** (#171) through `agy acp` (Agent Client Protocol, JSON-RPC over stdio), signed in with the user's Google account (`agy login`).
- **Setup is one click per step, no terminal** (#173, modeled on WALI): the app detects each CLI; a missing or too-old Codex / Antigravity is installed or updated by the app on one click (Codex: OpenAI's official release binary into the app's data folder; Antigravity: Google's official installer script). **No agent is bundled with xrpVibe**, Claude Code included (user decision 2026-12-16): users who never use one don't download it, users who have one keep theirs. Claude: the app keeps only the Agent SDK's JavaScript (about 5 MB) and runs the user's installed Claude Code (`pathToClaudeCodeExecutable`); the SDK's per-platform Claude Code binaries (`@anthropic-ai/claude-agent-sdk-<platform>`, about 400 MB each) are excluded from the installer (App shell).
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
- `app/src/agent/pages.ts` (`PageBridge`: the open robot pages, for tools that show or read the page, #189)
- `web/src/agent/PageBridge.tsx`, `web/src/agent/screenshot.ts` (the page's side of it)
- `app/src/agent/tools.ts` (`XrpTools`: tool table and implementations, shared by MCP and the chat bridge)
- `app/src/agent/approvals.ts` (`ApprovalBroker`)
- `app/src/agent/mcp-server.ts` (`createMcpHandler`)
- `app/src/agent/external.ts` (`ExternalAgents`: registers the MCP server in the user's own agents, #180)
- `app/src/agent/instructions.md` (system instructions given to chat agents; bundled as text)
- `app/src/agent/providers/base.ts` (`AgentProvider` interface, `ProviderNotReady`)
- `app/src/agent/providers/codex.ts` (`CodexProvider`, `CodexRpc`)
- `app/src/agent/providers/claude.ts` (`ClaudeProvider`)
- `app/src/agent/providers/antigravity.ts` (`AntigravityProvider`, `AcpClient`; #171)
- `app/src/agent/installers.ts` (`installCodex`, `installClaudeCode`, `installAntigravity`, `cliVersion`; #173)
- `app/src/agent/spawn-cli.ts` (`findCli`, `spawnCli`: run an installed CLI on Windows and macOS)
- `app/src/agent/secrets.ts` (API key with Electron `safeStorage`)
- `app/src/agent/chats.ts` (`ChatStore`)
- `app/src/agent/bridge.ts` (`AgentBridge`: chats ↔ providers ↔ browser)
- `app/src/agent/api.ts` (`agentRoutes`)

Website (`web/src/agent/`):

- `web/src/agent/agent-client.ts` (`AgentClient` for `/api/agent`)
- `web/src/agent/AgentChat.tsx` (page component)
- `web/src/agent/AgentSidebar.tsx` (agent panel next to any subpage, issue #75)
- `web/src/agent/last-chat.ts` (the last opened chat per robot)
- `web/src/agent/ChatView.tsx` (the messages of one chat), `chat-state.ts` (events → turns), `WorkLog.tsx` (steps, approvals), `Composer.tsx` (input, images, model), `dictation.ts`
- `web/src/agent/ProviderSetup.tsx` (provider cards and the step-by-step setup; #173)
- `web/src/agent/ExternalAgent.tsx`, `web/src/agent/ExternalApprovals.tsx` (use the robot tools from an agent outside the website, #180)
- `web/src/agent/logos.tsx` (provider logo marks; #173)

Tests: `tests/app/agent/*.test.ts` (Vitest `app` project), `tests/web/agent/*.test.tsx`.

## Imports

- Connection (app side, `app/src/connection/manager.ts`): `ConnectionManager.summaries()`, `.session(robotId)`, `.connect()`, `.disconnect()`, `.switch()`, `.addListener()`, `.onSession()`; `ManagedSession`.
- Connection (`@xrpcode/core`): `RobotSession` (`info`, `refreshInfo`, `exec`, `run`, `stop`, `listDir`, `readFile`, `onConsole`, `running`), `ExecResult`, `DirEntry`, `RobotError`, `RobotBusyError`, `resolveSlug`, `formatSlug`, `SYSTEM_PATHS`; Coding Panel's `FileStatus`, `SyncResult` (`core/src/workspace/types.ts`).
- Coding Panel (app side, `app/src/workspace/manager.ts`): `WorkspaceManager.workspace(robotId)`, `Workspace.status`, `.pull`, `.upload`, `WorkspaceManager.path(robotId)`; `gitCommitPush`, `gitStatus` (`app/src/workspace/git.ts`); on the website `setupWifi`, `readConfig`, `setName` (`xrp-local`), `restart` (Robot setup), `loadSavedNetworks`, `CommitPushDialog`, `workspaceClient`, `useCodingStore`, `editorSelection`.
- Digital Twin: `parseTwin`, `serializeTwin`, `applyTwinChanges` (`@xrpcode/core`), `requestTwinReload` (website). `robot_wiring` returns the file's JSON as it is (unknown fields are passed through).
- Doc: `/docs/<page>.md`, `/llms.txt`, `/docs-index.json` on the website (`specs/doc.md`).
- App shell: `dataDir()`, `Settings` (`codexPath`), `readJsonFile` / `writeJsonFile`, `HttpError`; App shell registers `routes` at `/api/agent` and hands `/mcp` to `mcpHandler`; the `/mcp` security rule (`specs/app-shell.md` → `security.ts`).
- Website: `useConnection()` (`mode`), `appRequest`, `appSocket` from Connection, `CurrentRobot` from Site.
- External: `@modelcontextprotocol/sdk` (1.x; `McpServer`, `StreamableHTTPServerTransport`), `@anthropic-ai/claude-agent-sdk` (bundles the Claude Code CLI), `zod` (tool schemas), `cross-spawn`; the user's installed `codex` CLI (≥ 0.150; the app-server protocol is checked against `codex app-server generate-json-schema`).

## Implementations

### app/src/agent/index.ts

- #171/#173: `createAgent` builds the three providers (`codex`, `claude`, `antigravity`) and no `Integrations`; `agentRoutes({bridge, store, providers})`.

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

### app/src/agent/pages.ts (#189)

The link between the app and the robot pages open in the browser.

- `class PageBridge` (messages: `AppToPage` / `PageToApp` in `core/src/agent/types.ts`):
  - `attach(robotId, socket)`: called by `WS /api/agent/pages/:robotId`. The page sends `{type: "active"}` when it opens and whenever its window gets the focus; the last active page of a robot answers the requests. Closing the socket detaches the page and fails its open requests.
  - `isOpen(robotId): boolean`.
  - `showApprovals(robotId, pending: ExternalApproval[])` (#180): remembers what external agents wait for and sends `{type: "approvals", pending}` (always the whole list) to every page of the robot; a page that attaches later gets a non-empty list at once.
  - `request<T>(robotId, action: PageAction, args?, timeoutMs = 10 000): Promise<T>`: sends `{type: "request", id, action, args}` and waits for `{type: "reply", id, result}` or `{type: "reply", id, error}`. No page open → `ToolError("The robot's page is not open. Ask the student to open the robot on the XRPCode website, on this computer.")`; an error reply → `ToolError(error)`; no answer in time → `ToolError("The robot's page did not answer.")`.
  - Malformed messages are ignored.
- `PageAction`: `"current_page" | "open_page" | "screenshot" | "git_setup" | "configure_wifi" | "robot_settings" | "twin_reload"`.

### app/src/agent/tools.ts

- `class ImageResult {data: string (base64), mimeType: string}`: a tool result that MCP returns as an image content block.
- `class XrpTools(manager, workspaces, consoleLog, docs, approvals, chats: Pick<ChatStore, "get">, pages = new PageBridge())`.
  - **One robot per chat (#183)**: in a chat (`ctx.chatId` set) a missing `robot` means the chat's robot (connected or not), and naming another robot is `ToolError("This chat is about <label>. Open the other robot's Agent tab to work with it.")`. External CLIs (`chatId: null`) use `resolveRobot` and may address any robot.
  - **Disconnects (#183)**: a tool that talks to the robot waits up to 10 s (`RECONNECT_WAIT_MS`, checked every 250 ms) for `manager.session(id)`, then fails with `ToolError("The robot is disconnected; ask the student to reconnect it.")`. The same text is returned when the connection ends during a call (`TransportClosedError`). The turn and the chat go on; tools that need no robot (`list_robots`, `robot_status`, `workspace_status`, `read_console`, docs) keep working.
  - `TOOLS: ToolDef[]` where `ToolDef = {name; kind: "read" | "act"; description; input: ZodRawShape; handler(args, ctx: {chatId: string | null}): Promise<unknown>}`. Results are JSON-serializable (returned to MCP as one text content block with the JSON, or the string itself).
  - Robot errors are turned into `ToolError` with a short explanation (busy → "A program is running on the robot. Call stop_program first, or wait.").
- `kind`: `"read"` (no robot changes) or `"act"` (changes files on the robot or moves it). The table is the complete tool set; descriptions become the MCP tool descriptions. Every robot has a workspace in the app (Coding Panel creates it on first connect), so there is no tool that writes robot files directly: agents edit the workspace and call `upload_files`.

| Tool | Kind | Arguments | Result |
|---|---|---|---|
| `list_robots` | read | – | `[{id, name, slug, model, transport, state, running}]` from `summaries()` (no robot traffic) |
| `robot_status` | read | `robot?`, `refresh=false` | summary + cached `info()` (`refreshInfo()` only if `refresh`) + workspace path |
| `robot_wiring` | read | `robot?` | parsed `/lib/xrpcode/twin.json` (notes per connector, motors and ports), read once per session and cached; `{}` if missing |
| `twin_update` | act | `robot?`, `changes`: `TwinChanges` (`specs/digital-twin.md` → `twin-changes.ts`) | `{chassis, motors, notes}` after the change, see below (#188) |
| `list_robot_files` | read | `robot?`, `path="/"` | `DirEntry[]` from the robot |
| `read_robot_file` | read | `robot?`, `path` | text (≤ 256 KB; binary → error) |
| `workspace_status` | read | `robot?`, `refresh=false` | `{path, syncRoot, syncDir, files: FileStatus[]}` (linked folder, its sync root and the absolute sync directory) |
| `read_console` | read | `robot?`, `max_bytes=4000` | recent console text (`ConsoleLog.tail`) |
| `upload_files` | act | `robot?`, `paths?`, `force=false` | `SyncResult` (workspace → robot) |
| `pull_files` | act | `robot?`, `paths?` | `SyncResult` (robot → workspace; never overwrites local changes) |
| `run_program` | act | `robot?`, `path`, `upload_first=true`, `wait_s=20` | see below |
| `run_scratch` | act | `robot?`, `path`, `wait_s=20` | like `run_program`, see below |
| `stop_program` | act | `robot?` | `{stopped: true}` |
| `exec_python` | act | `robot?`, `code`, `timeout_s=10` | `ExecResult` of a short snippet in the raw REPL (for quick checks, e.g. reading a sensor) |
| `commit_and_push` | act | `robot?`, `message` (1–200 characters) | `{pushed: true, git: GitStatus}`, see below (#191) |
| `current_page` | read | `robot?` | `{robot: slug, subpage, openFile: string \| null, selection: {text, startLine, endLine} \| null}` of the open robot page (#189) |
| `open_page` | act | `robot?`, `subpage`: `code`, `control`, `robot`, `connection`, `agent`; `file?` (robot path, only with `code`) | `{opened: subpage}` (#189) |
| `page_screenshot` | read | `robot?`, `target="page"`: `page` or `twin` | `ImageResult` (PNG) (#189) |
| `connect` | act | `robot?`, `transport?`: `usb`, `bluetooth`, `wifi` | `{robot, transport, state, running}` after `manager.connect` (#190) |
| `disconnect` | act | `robot?` | `{robot, transport, state, running}` after `manager.disconnect` (#190) |
| `switch_transport` | act | `robot?`, `transport`: `usb`, `bluetooth`, `wifi`, `auto` | `{robot, transport, state, running}` after `manager.switch` (`auto` = `null`) (#190) |
| `configure_wifi` | act | `robot?`, `ssid`, `password?` | `{ip, restarted: true, robot: {robot, transport, state, running}}`, see below (#190) |
| `robot_settings` | act | `robot?`, `name?` | `{name, wirelessMode: "wifi" \| "bluetooth", wifiNetwork: string \| null}`; `name` renames the robot first (#190) |
| `docs_index` | read | – | `/llms.txt` |
| `docs_search` | read | `query` | search results |
| `docs_read` | read | `path` | page markdown |

- `run_program`:
  1. If `upload_first`: `upload_files(robot)`; conflicts → `ToolError` naming the files.
  2. `mark = consoleLog.mark(robotId)`; start `session.run(path, () => {})` without awaiting (output reaches the console log through `onConsole`).
  3. Wait until the run promise settles or `wait_s` (max 120) passes. Return `{finished: boolean, output: consoleLog.since(mark).slice(-8000), error: stderr || null}`. A program still running keeps running; the agent can call `read_console` and `stop_program`.
- `run_scratch` (#186): `readScratch(folder, path, 64 KB)`, approval (the detail shows the code), then `session.run(path, cb, source)`: the code runs through the raw REPL and is never written to the robot. Refused while a program runs. Output and `wait_s` as in `run_program`.
- `exec_python` refuses code longer than 4 KB and while a program runs.
- `commit_and_push` (#191): the Code page's **Commit & push** (`gitCommitPush(path, syncDir, message)` of Coding Panel's `git.ts`), run by the app itself, so an agent whose sandbox has no network can still push, with one approval. Needs no robot connection. When Git has no identity, is not signed in, or has no credential manager (`git_identity`, `git_auth`, `gcm_missing`), the page opens its Commit & push dialog at that step with the message filled in (`git_setup`, args `{setup, message}`) and the tool fails with `ToolError("<reason> The robot's page now asks the student for it and pushes from there; wait until the student says it is done.")`; without an open page the text asks to open the Code page and use Commit & push. Other failures return git's own output.
- Connection tools (#190): `connect`, `disconnect` and `switch_transport` do what the Connection page's buttons do and need no open page. In a chat `connect` is about the chat's robot, also while it is disconnected.
- `configure_wifi` (#190): done by the open page (`configure_wifi`, up to 180 s) on the same path as the Wi-Fi setup dialog: `setupWifi` (tests the network on the robot, saves only what works), then `restart` with reconnect. Refused while a program runs and while the robot is connected over Wi-Fi (use USB or Bluetooth). Without `password` the page uses the network remembered in this browser; an unknown network fails with a text that asks the student to use **Set up Wi-Fi** on the Connection page. The password is never shown in the approval (`"(hidden)"`). The tool description tells agents not to ask for passwords first, because a chat goes to the agent's provider.
- `robot_settings` (#190): done by the open page (`readConfig`, `setName`); asks for approval only when `name` is given. Invalid names (`isValidName`) are refused before the approval.
- `twin_update` (#188): refused while a program runs; after the approval it reads `twin.json` (missing or invalid → empty twin; any other read error fails), applies `applyTwinChanges`, sets `updated` to now (at least the old value + 1), writes the file (8 KB limit), refreshes the `robot_wiring` cache and sends `twin_reload` to an open page (failures ignored). A change that is not possible → `ToolError` with the reason. Motor rule (in the description): a motor is a motors entry on its port plus a note on that port saying what it does; other parts are a note with the part's name first, then instructions for the student, then a link; the battery is left out. The robot never sends camera pictures (user decision 2026-12-16).
- The page tools (#189) go through `PageBridge.request`; they never talk to the robot. `page_screenshot` waits up to 30 s.
- `stop_program` and `open_page` are always allowed without approval (they do not touch files or move the robot).
- Every other `act` tool call passes through `approvals.check(ctx.chatId, call)` first (see below).

### app/src/agent/scratch.ts

- `SCRATCH_DIR = ".xrpcode/tmp"` below the linked project folder: test and debug programs. Dot folders are never synced, so they never become robot files (#186).
- `ensureScratchDir(folder): Promise<string>`: creates it with a `.gitignore` containing `*` (never committed); an existing `.gitignore` is kept.
- `readScratch(folder, path, maxBytes): Promise<string>`: `path` is inside the scratch folder, starts with `.xrpcode/tmp/`, or is absolute; links are resolved. Outside the folder, missing, not a file or too large → `ToolError`.

### app/src/agent/approvals.ts

Robot actions physically move a robot, so every agent asks the user before each `act` tool (except `stop_program` and `open_page`).

- `class ApprovalBroker(store, pages: ApprovalPages)` (`PageBridge` is the `ApprovalPages`)
  - `check(chatId: string, call: {name; args}): Promise<void>`:
    - The chat's policy is `"allow_robot_actions"` (the user chose "Allow robot actions for this chat"): allowed.
    - Otherwise: emits an `approval_request` event for that chat (`kind: "robot"`, summary like "Run /drive.py on alice-0c85e", detail = arguments) through `onRequest` and waits for the user's decision (timeout 10 minutes → declined). Declined → `ToolError("The user declined this action.")`.
  - `checkExternal({robotId, agent, signal?}, call): Promise<void>` (#180), for a call without a chat (the user's own Claude Code, Codex, …): there is no chat to ask in, so the question goes on the robot's page through `pages.showApprovals` and leaves it once settled. Always asks (no "for this chat"). Declined → the same `ToolError`; no page open 60 s after the call (`NO_PAGE_TIMEOUT_MS`; a page opened meanwhile shows the question) → `ToolError` asking to open the robot's page; 10 minutes without an answer → declined; `signal` aborted (the agent closed the request) → withdrawn, so a late "Allow" cannot move the robot.
  - `resolve(requestId, decision: "accept" | "accept_for_chat" | "decline")`: `accept_for_chat` also sets the chat's policy (through `ChatStore.update`).
  - `onRequest(cb)`: the bridge stores and broadcasts the event.

### app/src/agent/mcp-server.ts

- `MCP_URL = "http://127.0.0.1:" + PORT + "/mcp"` is exported here (moved from the removed `integrations.ts`, #173).

- `createMcpHandler(tools: XrpTools, instructions: string, version) -> (req, res, parsedBody) => Promise<void>`: **stateless** Streamable HTTP. For each request:
  - `chatId` = the `chat` query parameter of `req.url` (or `null`: an agent outside the website, #180). The tool context also has `agent` (`agentName(user-agent)`: "Claude Code", "Codex", "Antigravity" or "An AI agent") and `signal` (aborted when `res` closes).
  - `server = new McpServer({name: "xrpcode", version}, {instructions: <short text: what the tools do, that the robot's files live in the sync directory of the linked project folder (see `workspace_status`: only files under `syncRoot` are synced; dot files, `README.md`, `AGENTS.md`, `CLAUDE.md` and `.xrpignore` patterns never are) and must be uploaded with upload_files before run_program, and that the robot is slow so avoid polling>})`; every tool of `TOOLS` registered with `server.registerTool(name, {description, inputSchema, annotations: {readOnlyHint: kind === "read", destructiveHint: false, openWorldHint: name.startsWith("docs_")}}, args => handler(args, {chatId}))`; an `ImageResult` becomes `{type: "image", data, mimeType}`; a `ToolError` becomes `{isError: true, content: [{type: "text", text: message}]}`.
  - `transport = new StreamableHTTPServerTransport({sessionIdGenerator: undefined})`, `server.connect(transport)`, `transport.handleRequest(req, res, parsedBody)`; both are closed when `res` closes. Building a server per request is cheap (no I/O) and gives each request its chat id without shared state.
- `instructions` are sent only when `chatId` is `null` (chat agents have `instructions.md`): `externalInstructions()` from `bridge.ts`.
- No token: App shell's security hook allows `/mcp` only with a `127.0.0.1`/`localhost` Host header and refuses any request that carries an `Origin` header (web pages cannot reach it; local programs can, which they could already do through the serial port).

### app/src/agent/external.ts (#180)

- `class ExternalAgents(deps: {find(id), run(path, args)})`; `ExternalAgents.create({codexPath})` uses `findCodex` / `findCli` and `runToEnd` (30 s) from the home folder with the user's own environment (never the app's private Claude config).
  - `registered(id): Promise<boolean>`: `claude mcp get xrpcode` / `codex mcp get xrpcode` exits 0 and prints `MCP_URL`; `agy mcp list` prints `xrpcode`. No CLI → `false`.
  - `add(id)`: removes an old entry, then `claude mcp add --transport http --scope user xrpcode <MCP_URL>`, `codex mcp add xrpcode --url <MCP_URL>`, `agy mcp add xrpcode <MCP_URL>`.
  - `remove(id)`: `claude mcp remove --scope user xrpcode`, `codex mcp remove xrpcode`, `agy mcp remove xrpcode`; already gone is fine.
  - Errors: `400 not_installed`, `502 external_failed` with the end of the command's output.

### app/src/agent/instructions.md

The app's system prompt, appended to the provider's own one for chat-panel agents (rewritten in #184; bundled, users cannot change it). Order: the agent's own prompt → this file → the project's instruction files (`projectInstructions`, `bridge.ts`). Template variables: `{name}`, `{slug}`, `{model}`, `{syncRoot}`, `{systemPaths}` (from `SYSTEM_PATHS`). Only operating rules for agents belong here; what a human would also want to read goes into the docs.

- Before `## Rules`: the robot of this chat, the working directory, only files under `{syncRoot}/` are the robot's, `upload_files` after editing.
- From `## Rules` on (no chat-specific variables, so external agents get the same text, see `mcp-server.ts`); these win over project instructions:
  - Audience: elementary to high school; plain words, short sentences, terms explained; say what will change before changing it; a comment per block of code.
  - Safety: bounded programs, motors stopped at the end, free space on the floor, `stop_program`; never edit `{systemPaths}`; a declined approval is not worked around.
  - Robot: `run_program`, tests in `.xrpcode/tmp/` with `run_scratch`, one-off sensor readings with `exec_python`, `read_console` at most every 2 s, the connection, Wi-Fi (no passwords in the chat) and page tools, `commit_and_push` only when wanted.
  - Wiring: `robot_wiring` before code that uses parts; assume the twin is right; ask the student to check the plug when a part fails; when asked to (re)wire, `twin_update` plus instructions for the student, never computer use; a motor is a model plus a note on the same port.
  - Docs: `docs_search` / `docs_read`; link the page, never the `.md`; the app/website bug rule (#199: GitHub repository from the docs, debug, issue labeled `Bug`).

### core/src/agent/types.ts

- `PageAction`, `AppToPage = {type: "request", id, action: PageAction, args}`, `PageToApp = {type: "active"} | {type: "reply", id, result?, error?}` (#189, see `pages.ts`).

- `type AgentEvent` (JSON, `type` field), sent to the browser and stored in the chat log:
  - `{type: "user", text, images?: ChatImage[]}` (`ChatImage = {name, mime}`: a file stored with the chat, #193)
  - `{type: "delta", text}` (streamed assistant text; not stored, the final `assistant` is)
  - `{type: "assistant", text}`
  - `{type: "reasoning_delta", text}` (streamed thinking, not stored) and `{type: "reasoning", text}` (a finished thought; #179)
  - `{type: "tool", id, name, input, status: "running" | "done" | "error", output?}` (MCP tool calls and the provider's own tools: shell commands, file reads)
  - `{type: "file_change", id, path, diff, status}`
  - `{type: "approval_request", requestId, kind: "robot" | "command" | "file", summary, detail}` and `{type: "approval_resolved", requestId, decision}`
  - `{type: "turn_end", reason: "done" | "interrupted" | "error", error?}`
  - `{type: "status", provider, ready: boolean, message?}`
- Every event may carry `at?: number` (ms since the epoch, set by `AgentBridge`; strictly increasing, so it also identifies the event: a replayed event is recognized by its `at`). Events of older logs have none.
- `output` and `diff` are cut to 16 KB in events.
- A provider may complete a `tool` with `name: ""` and `input: null`: readers keep the name and input of the earlier event with the same `id`.
- `isTransientEvent(e): boolean`: `delta`, `reasoning_delta` and `status` (sent, never stored).
- `interface AgentModel { id: string; label: string; description?: string; isDefault?: boolean }` (#181).
- `IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"]`, `MAX_IMAGE_BYTES = 5 MB`, `MAX_IMAGES = 4` (per message), `interface ImageUpload { mime: string; data: string }` (base64; #193).
- `type ProviderId = "codex" | "claude" | "antigravity"` (#171).
- `interface ProviderInfo { id: ProviderId; label: string; installed: boolean; version: string | null; needsUpdate: boolean; canInstall: boolean; installing: boolean; installError: string | null; signedIn: boolean; account: string | null; loginPending: boolean; message: string | null; images?: boolean }` (the `GET /providers` items; #173 adds `version`, `needsUpdate`, `canInstall` (the app can install/update it on click: Codex and Antigravity on Windows/macOS), `installing`, `installError`, `loginPending`; `images` is `false` when the agent cannot read images, absent when unknown, #193).
- `interface Chat { id: string; robotId: string; provider: ProviderId; title: string; created: number; providerSession: string | null; policy: "ask" | "allow_robot_actions"; allowedTools: string[]; model?: string | null }` (`model`: the picked model id, `null`/absent = the agent's default, #181).

### app/src/agent/providers/base.ts

- `interface AgentProvider`:
  - `id: ProviderId`, `label: string`.
  - `status(): Promise<ProviderInfo>` (fields as in `core/src/agent/types.ts`).
  - `startChat(chat, cwd: string, instructions: string, mcpUrl: string): Promise<string>` (provider thread/session id).
  - `send(chat, text, emit: (e: AgentEvent) => void, images?: LocalImage[]): Promise<void>` (resolves when the turn ends; emits events meanwhile). `LocalImage = {path, mime}`: absolute path of a stored image (#193). `chat.model` is the model to use (#181).
  - `models?(): Promise<AgentModel[]>` (#181): the models the user can pick; `[]` when unknown (the menu is hidden). May throw.
  - `interrupt(chat): Promise<void>`.
  - `resolveApproval(requestId, decision): Promise<void>` (for the provider's own command/file approvals).
  - `close(): Promise<void>`.
- `class ProviderNotReady extends HttpError` (`412 provider_not_ready`).

### app/src/agent/spawn-cli.ts

- `findCli(name: "codex" | "claude" | "agy", override?: string | null): Promise<string | null>`: `override` if it exists; else a search of `PATH` (with `PATHEXT` on Windows: `.cmd`, `.exe`); else the extra locations (#173): `appBinDir()` (= `dataDir()/agent/bin`, where the app installs Codex) for every name, for `agy` the installer's defaults `%LOCALAPPDATA%\\agy\\bin\\agy.exe` (Windows) and `~/.local/bin/agy` (macOS), and for `claude` the native installer's defaults `%USERPROFILE%\\.local\\bin\\claude.exe` (Windows) and `~/.local/bin/claude` (macOS).
- `findCodex(override?): Promise<{path: string; version: string} | null>` (#173): every Codex found (override, `PATH`, `appBinDir()`), the first whose `cliVersion` ≥ `CODEX_MIN_VERSION`; if none is new enough, the first found (then `needsUpdate`). Electron apps started from the Dock on macOS get a minimal `PATH`, so on macOS the login shell's `PATH` is read once (`$SHELL -ilc 'echo $PATH'`, 5 s timeout) and used for every search and spawn.
- `spawnCli(path, args, opts)`: `cross-spawn` (handles Windows `.cmd` shims without `shell: true` and with correct quoting), with that `PATH`.

### app/src/agent/providers/codex.ts

- `class CodexRpc`: JSON-RPC 2.0 over the stdio of `codex app-server` (one JSON object per line, `readline`).
  - `start(codexPath)`: spawns the process with `spawnCli` (path from `findCli("codex", settings.codexPath)`), sends `initialize {clientInfo: {name: "xrpcode", title: "XRPCode", version}}`, then the `initialized` notification.
  - `request(method, params): Promise<result>` (id counter, pending map, 60 s default timeout), `onNotification(cb)`, `onServerRequest(cb)` (cb returns the response result); restarts the process once if it exits unexpectedly.
- `class CodexProvider implements AgentProvider`:
  - `start` uses `findCodex(settings.codexPath)`; after an install/update the running app-server is closed so the next request starts the new binary.
  - `status()`: none found → `installed: false`, `canInstall: true`, message "Codex is not installed". Found → `version`, `needsUpdate` (version < `CODEX_MIN_VERSION`; then `signedIn: false` and message "Codex <v> is too old; update it"). Else `account/read` → `signedIn` and the account label. `installing` / `installError` come from the installer job; `loginPending` while a device-code login is open.
  - `login({apiKey?})` (#173, the WALI flow): `account/login/start {type: "chatgptDeviceCode"}` → `{loginId, verificationUrl, userCode}`, returned to the page (the app does **not** open a browser; the page opens the link in a new tab and shows the code). A new login cancels a pending one (`account/login/cancel`). Completion arrives as `account/login/completed` → `loginPending` false, status refreshed. API-key sign-in: `account/login/start {type: "apiKey", apiKey}`.
  - `cancelLogin()`: `account/login/cancel {loginId}` of the pending login.
  - `startChat`: `thread/start {cwd, approvalPolicy: "on-request", sandbox: "workspace-write", developerInstructions: instructions, config: {"mcp_servers.xrpcode.url": mcpUrl}}` → thread id.
  - `send`: `turn/start {threadId, input: [{type: "text", text}]}`, then maps notifications until `turn/completed`:
    - `item/agentMessage/delta` → `delta`; `item/completed` of an agent message → `assistant`.
    - `item/started` / `item/completed` of `commandExecution` → `tool` (name `shell`, input = command, output), of `fileChange` → `file_change`, of `mcpToolCall` → `tool`.
    - `turn/completed` → `turn_end` (`done`, or `interrupted` / `error` from its status).
    - `error` notifications → `turn_end` with `error`.
  - Server requests: `item/commandExecution/requestApproval` and `item/fileChange/requestApproval` → emit `approval_request` (`kind` `command` / `file`) and answer `{decision: "accept" | "acceptForSession" | "decline"}` when the user decides (`accept_for_chat` → `acceptForSession`). Approval requests for calls to the `xrpcode` MCP server are answered `accept` automatically (`ApprovalBroker` asks the user itself). Other server requests → JSON-RPC error "not supported".
  - `interrupt`: `turn/interrupt {threadId, turnId}`.
  - Exact field names follow the protocol schema of Codex ≥ `CODEX_MIN_VERSION` (`chatgptDeviceCode` was checked on 0.166 in WALI); `tests/app/agent/codex-schema.test.ts` checks the methods and fields used here against `codex app-server generate-json-schema` output when `codex` is installed.

- Reasoning (#179): turns ask for `summary: "auto"`; `item/reasoning/summaryTextDelta` → `reasoning_delta`, a completed `reasoning` item with a summary → `reasoning`. Models (#181): `model/list` (hidden ones left out); `turn/start` gets `model` when the chat has one. Images (#193): `{type: "localImage", path}` input items.

### app/src/agent/providers/claude.ts

- `class ClaudeProvider implements AgentProvider` using `query()` from `@anthropic-ai/claude-agent-sdk`, one `query` per turn. The default `deps.query` loads the SDK with a dynamic `import()` on first use (#166): the SDK is ESM-only and external to the CommonJS bundle, so a static (value) import compiles to `require()` and the app fails to start; only `import type` may be static:
  - Claude Code is the user's own install (#173, not bundled): `findCli("claude")` → `pathToClaudeCodeExecutable` in every `query`'s options.
  - `status()`: none found → `installed: false`, `canInstall: true` (Windows/macOS), message "Claude Code is not installed". Found → `version` (`cliVersion`), `needsUpdate` when older than `CLAUDE_MIN_VERSION` (installers.ts). `signedIn` = an API key is stored (`secrets.getApiKey()`) and the CLI is installed and new enough. `installing` / `installError` from the installer job.
  - `install()`: `installClaudeCode()` (never rejects; failure → `installError`).
  - `startChat`: no process yet; returns `""` (the SDK session id is learned from the first turn's init message and stored as `chat.providerSession`).
  - `send(chat, text, emit)`: `query({prompt: text, options})` with `options = {cwd, resume: chat.providerSession || undefined, abortController, settingSources: [] (no settings files; the bridge adds the project's instruction files, #184), systemPrompt: {type: "preset", preset: "claude_code", append: instructions}, mcpServers: {xrpcode: {type: "http", url: mcpUrl}}, allowedTools: ["mcp__xrpcode"], permissionMode: "default", canUseTool, includePartialMessages: true, env: {PATH, ANTHROPIC_API_KEY: key, CLAUDE_CONFIG_DIR: dataDir() + "/agent/claude-config"}}`; iterates the messages:
    - `system` init → store `session_id` as `chat.providerSession`; `stream_event` text deltas → `delta`; `assistant` text blocks → `assistant`, `tool_use` blocks → `tool` running; `tool_result` blocks (in the following `user` message) → `tool` done/error; `result` → `turn_end` (`error` when `is_error`).
    - `CLAUDE_CONFIG_DIR` points to an app-private folder so the bundled CLI never picks up the user's own Claude.ai login; only the API key is used.
    - `allowedTools: ["mcp__xrpcode"]` pre-allows the XRP tools in Claude (the `ApprovalBroker` asks for `act` tools instead, so the user sees one prompt, not two).
    - The installed Claude Code is a native executable, so no JavaScript runtime is involved (the former Electron-as-Node `spawnClaudeCodeProcess` is removed, #173).
  - `canUseTool(toolName, input)`: for Claude's own tools that need permission (Bash, Write, Edit, …): if `toolName` is in `chat.allowedTools` → allow; else emit `approval_request` (`kind` `command` for Bash, `file` for edits, with the command or path and a diff preview) and return `{behavior: "allow", updatedInput: input}` or `{behavior: "deny", message: "The user declined."}` on the user's decision. `accept_for_chat` adds the tool name to `chat.allowedTools`.
  - `interrupt`: `abortController.abort()` of the running turn (emits `turn_end` `interrupted`). `close`: aborts running turns.
  - Claude Code missing or too old → `send` throws `ProviderNotReady("Install Claude Code")`; missing API key → `ProviderNotReady("Add your Anthropic API key")`.
  - A `resume` that fails (session files gone) starts a new session with the short note "Earlier messages are shown above but the agent no longer remembers them" (see `chats.ts`).

- Reasoning (#179): `thinking: {type: "adaptive", display: "summarized"}`; `thinking_delta` → `reasoning_delta`, `thinking` blocks → `reasoning`. Models (#181): `supportedModels()` of a query that never gets a prompt, cached for the CLI and key; the turn's `model` option is `chat.model`. Images (#193): the prompt is one streamed user message with base64 `image` blocks before the text.

### app/src/agent/providers/antigravity.ts (#171)

Antigravity's CLI `agy` speaks the Agent Client Protocol (ACP, https://agentclientprotocol.com, protocol version 1) on `agy acp`: JSON-RPC 2.0, one JSON object per line over stdio, the same framing as `CodexRpc`.

- `class AcpClient` (like `CodexRpc`): `start(agyPath)` spawns `agy acp` with `spawnCli`, sends `initialize {protocolVersion: 1, clientCapabilities: {fs: {readTextFile: false, writeTextFile: false}, terminal: false}, clientInfo: {name: "xrpcode", title: "XRPCode", version}}` and keeps the result's `agentCapabilities` (`loadSession`, `mcpCapabilities.http`). `request`, `notify`, `onNotification`, `onServerRequest`; restarts once on an unexpected exit. Agent→client requests other than `session/request_permission` (e.g. `fs/*`, `terminal/*`) → JSON-RPC error "not supported".
- `class AntigravityProvider implements AgentProvider` (`id: "antigravity"`, label "Antigravity"):
  - `status()`: `findCli("agy")`; none → `installed: false`, `canInstall: true`. Found → `version` from `agy --version`; `signedIn` = `agy login --status` exits 0 (10 s timeout); `account: null` (the CLI does not report it). `needsUpdate` is always false (Antigravity updates itself; see `installAntigravity`).
  - `login()`: spawns `agy login` (it opens the browser for the Google sign-in), `loginPending` until it exits (timeout 5 min, then killed). Returns `{}` (nothing for the page to show). `cancelLogin()` kills it.
  - `startChat(chat, cwd, instructions, mcpUrl)`: `session/new {cwd, mcpServers}` → `sessionId`. `mcpServers` = `[{type: "http", name: "xrpcode", url: mcpUrl, headers: []}]` when `mcpCapabilities.http`; otherwise `[]`, and before the first session the provider registers the server once with `agy mcp add xrpcode <MCP_URL>` (silently, no user step; skipped when `agy mcp list` already lists `xrpcode`). `instructions` are kept and sent as the first text block of the chat's first prompt (ACP has no system-prompt field).
  - Resume: when `chat.providerSession` is set and `loadSession` is supported → `session/load {sessionId, cwd, mcpServers}` (replayed `session/update`s during the load are ignored); a failed load starts a new session with the "no longer remembers" note (`chats.ts`).
  - `send(chat, text, emit)`: `session/prompt {sessionId, prompt: [{type: "text", text}]}` (no timeout; the result arrives when the turn ends). Meanwhile `session/update` notifications for that session map to events by `update.sessionUpdate`:
    - `agent_message_chunk` (text content) → `delta`, accumulated; at the end of the turn the accumulated text → `assistant`.
    - `tool_call` → `tool` running (`id` = `toolCallId`, `name` = `title`, `input` = `rawInput` JSON); `tool_call_update` with `status` `completed` / `failed` → `tool` done / error with the text of its `content` (or `rawOutput`). A tool call whose `kind` is `edit` with `diff` content → `file_change` (`path`, unified diff built from `oldText` / `newText`).
    - `agent_thought_chunk`, `plan`, `user_message_chunk`, `available_commands_update` and unknown kinds are ignored.
    - The prompt result `{stopReason}` → `turn_end`: `end_turn` / `max_tokens` / `max_turn_requests` → `done`, `cancelled` → `interrupted`, `refusal` → `error` ("The agent refused"). A JSON-RPC error → `turn_end` `error` with its message.
  - `session/request_permission {sessionId, toolCall, options}`: if the tool call belongs to the `xrpcode` MCP server (its `title` or `rawInput` names `xrpcode`, or its title is one of `XrpTools`' tool names) → answer the first `allow_once` option at once (`ApprovalBroker` asks the user itself). Otherwise emit `approval_request` (`kind` `file` when `toolCall.kind` is `edit` / `delete` / `move`, else `command`; summary = `title`) and answer on the user's decision: allow → the `allow_once` option, allow for this chat → `allow_always` (falling back to `allow_once`), decline → `reject_once`; `{outcome: {outcome: "selected", optionId}}`. A turn that is interrupted answers pending requests `{outcome: {outcome: "cancelled"}}`.
  - `interrupt`: `session/cancel {sessionId}` notification. `close`: kills the process.
  - Not signed in → `send` throws `ProviderNotReady("Sign in to Antigravity")`.
  - Field names follow the ACP schema (v1); `tests/app/agent/antigravity-provider.test.ts` uses a fake ACP agent script. The first implementation step checks the real `agy acp` once on the Windows dev runner and records differences as a `Bug` issue.

- Reasoning (#179): `agent_thought_chunk` → `reasoning_delta`; the collected thought becomes one `reasoning` event when anything else follows. The answer text before a tool call is likewise emitted as `assistant` before that tool. Models (#181): the `models` field of `session/new` / `session/load` (`availableModels`, `currentModelId`), empty before the first session; `session/set_model` before a prompt when the chat's model differs from the session's. Images (#193): `image` prompt blocks when `promptCapabilities.image`, else the turn fails with "Antigravity cannot read images"; `status().images` is that capability once the agent has started.

### app/src/agent/installers.ts (#173)

One-click installs, so setup never needs a terminal. One job per CLI at a time (a second call while one runs returns the same promise); the provider reports `installing` / `installError` from it. Every download is HTTPS from the vendor's official location only.

- `CODEX_MIN_VERSION = "0.166.0"`; `CLAUDE_MIN_VERSION = "2.1.0"` (the Claude Code line the Agent SDK in `app/package.json` is built against; raise it with the SDK); `appBinDir() = dataDir()/agent/bin`.
- `cliVersion(path): Promise<string | null>`: runs `<path> --version` (10 s), returns the first `\d+\.\d+\.\d+` in the output. The answer is cached per path + modification time + size (#177), so status polls do not start a process; a failure is not cached.
- `compareVersions(a, b): -1 | 0 | 1` (numeric, by part).
- `codexAssetName(platform, arch): string | null`: win32 x64 → `codex-x86_64-pc-windows-msvc.exe`, win32 arm64 → `codex-aarch64-pc-windows-msvc.exe`, darwin x64 → `codex-x86_64-apple-darwin.tar.gz`, darwin arm64 → `codex-aarch64-apple-darwin.tar.gz`; anything else → `null` (then `canInstall: false`).
- `installCodex(deps = {fetch, platform, arch}): Promise<string>`: `GET https://api.github.com/repos/openai/codex/releases/latest` (header `Accept: application/vnd.github+json`) → the asset named `codexAssetName(…)` (missing → `HttpError(502, "install_failed", "No Codex download for this computer")`); downloads its `browser_download_url` to `appBinDir()/.download-<random>`; `.exe` → renamed to `appBinDir()/codex.exe`; `.tar.gz` → extracted with `tar -xzf <file> -C <tmpdir>` (macOS always has `tar`), the single file inside renamed to `appBinDir()/codex`, `chmod 0o755`. Replaces an older copy atomically (rename over it). Returns the path, then `cliVersion` must succeed (else `install_failed`). Errors → `HttpError(502, "install_failed", <message>)`.
- `installAntigravity(deps = {platform, spawn}): Promise<void>`: runs Google's official installer: Windows `powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "irm https://antigravity.google/cli/install.ps1 | iex"`, macOS `/bin/bash -c "curl -fsSL https://antigravity.google/cli/install.sh | bash"`; no window (`windowsHide`), timeout 5 min; a non-zero exit → `install_failed` with the last 20 output lines. When `agy` is already installed, runs `agy update` instead. Other platforms → `canInstall: false`.
- `installClaudeCode(deps = {platform, spawn}): Promise<void>`: Anthropic's official native installer: Windows `powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "irm https://claude.ai/install.ps1 | iex"`, macOS `/bin/bash -c "curl -fsSL https://claude.ai/install.sh | bash"`; when `claude` is already installed (too old), `claude update` instead. Same timeout, output and error rules as `installAntigravity`; other platforms → `canInstall: false`.
- Electron's `PATH` is not refreshed by an install, which is why `findCli` also checks the installers' default locations.

### app/src/agent/secrets.ts

- `getApiKey(): Promise<string | null>`, `setApiKey(key)`, `deleteApiKey()`: the key is encrypted with Electron `safeStorage.encryptString` (macOS Keychain, Windows DPAPI) and stored in `dataDir()/agent/anthropic-key.bin` (`writeFileAtomic`). If `safeStorage.isEncryptionAvailable()` is false, `setApiKey` throws `HttpError(412, "secure_storage_unavailable")`. The key is never logged, never sent to the browser (status shows only `sk-ant-…` + last 4 characters), never written to settings files.
- `validateApiKey(key): Promise<boolean>`: `GET https://api.anthropic.com/v1/models` with `x-api-key` and `anthropic-version: 2023-06-01`; `200` → valid.

### app/src/agent/chats.ts

- `class ChatStore(root = dataDir() + "/agent/chats")`: chat metadata in `root/chats.json` (`readJsonFile` / `writeJsonFile`), events in `root/<id>.jsonl` (`fs.appendFile`, one event per line, except `isTransientEvent`), images in `root/<id>/<uuid>.<png|jpg|webp>`.
  - `create(robotId, provider, model = null) -> Chat`, `list(robotId) -> Chat[]` (newest first), `get(id)`, `update(id, patch)`, `append(id, event)`, `history(id) -> AgentEvent[]`, `delete(id)`. `saveImage(id, {mime, data}) -> ChatImage` (`400 bad_image` for another type, empty data or more than 5 MB), `imagePath(id, name) -> string` (`404 unknown_image` for a name that is not `<uuid>.<ext>`). `delete` removes the images too. The title defaults to the first 60 characters of the first user message ("Image" for a message with only images). Unknown chat → `HttpError(404, "unknown_chat")`.
- Restarting the app keeps chat history; a provider session that cannot be resumed starts a new provider thread and shows the note above.

### app/src/agent/bridge.ts

- `class AgentBridge(store, providers: Record<string, AgentProvider>, tools, approvals, workspaces, manager)`:
  - `send(chatId, text, images: ImageUpload[] = [])`: when a turn is running in that chat (#197), interrupts it (repeated every 500 ms until it ended, because a turn that is just starting may miss an interrupt), waits for its cleanup, then starts the new turn; a turn that does not end within 10 s → `HttpError(409, "turn_running")`. Several waiting sends run in the order they came. Images are saved with `ChatStore.saveImage` before the running turn is interrupted. Starts the provider chat lazily: `cwd = await workspaces.path(robotId)` (the linked project folder, i.e. the repo root, whose instruction files are added below; the default folder is created if missing), `instructions` = `instructions.md` filled with the robot's name/slug/model, `SYSTEM_PATHS` and the sync root (from `await workspaces.info(robotId)`: "only files under `<syncRoot>/` are the robot's files"), `mcpUrl = "http://127.0.0.1:27823/mcp?chat=" + chatId`. Emits the `user` event, then runs `provider.send` without awaiting. Every event gets its `at`, is stored (unless transient) and broadcast to the chat's WebSocket subscribers.
  - `projectInstructions(folder) -> string` (#184): "" or a `## Project instructions` section with the root's `AGENTS.md`, `CLAUDE.md` and `GEMINI.md` (missing, empty and identical files left out, each cut at 32 K characters), appended to `instructions` for every agent. Codex also loads `AGENTS.md` itself (harmless duplicate).
  - `externalInstructions() -> string` (#180): a lead for agents outside the website (`list_robots`, the `robot` argument, `workspace_status` for the folder, upload, approvals on the robot's page, bounded programs), under 2 KB with everything essential because Claude Code cuts MCP instructions there, then `instructions.md` from `## Rules` on.
  - `interrupt(chatId)`, `resolve(requestId, decision)` (routes to `ApprovalBroker` or the provider that issued it), `subscribe(chatId, socket)`.
  - One running turn per chat; several chats may run at once (e.g. one per robot).
  - `close()`: interrupts running turns and closes providers (App shell shutdown).

### app/src/agent/api.ts

- `agentRoutes(bridge, providers): FastifyPluginAsync`, registered at `/api/agent`. Errors go through App shell's error handler as `{code, message}` (`409 turn_running`, `404 unknown_chat`, `412 provider_not_ready`).
  - `GET /providers` → `ProviderInfo[]` (Codex, Claude, Antigravity in that order).
  - `POST /providers/:id/install` → `202` (#173): starts `installCodex` / `installAntigravity` (also used for updates); progress is read from `GET /providers`. `400 not_installable` when the provider cannot install or `canInstall` is false.
  - `GET /providers/:id/external` → `{registered}`; `POST` / `DELETE` (→ `204`) add or remove the MCP server in the user's own agent (`ExternalAgents`, #180).
  - `POST /providers/codex/login` → `{verificationUrl, userCode}` (device code, #173); body `{apiKey}` for API-key sign-in → `{}`. `POST /providers/antigravity/login` → `{}` (the app runs `agy login`, which opens the browser). `POST /providers/:id/login/cancel` → `204`.
  - `POST /providers/claude/api-key` `{apiKey}` → validates and stores (`400 invalid_api_key`); `DELETE /providers/claude/api-key`.
  - `GET /chats?robotId=` → `Chat[]`; `POST /chats` `{robotId, provider, model?}` → `Chat`; `GET /chats/:id` → `{chat, events}`; `PATCH /chats/:id` `{title?, policy?, model?}` (`model: null` = default; it applies from the next turn); `DELETE /chats/:id`.
  - `GET /providers/:id/models` → `AgentModel[]` (#181; `[]` when the provider has no list or it cannot be read).
  - `GET /chats/:id/images/:name` → the image bytes as `application/octet-stream` (the page knows the type from `ChatImage`; #193).
  - `POST /chats/:id/messages` `{text, images?: ImageUpload[]}` → `202` (body up to 30 MB; text or an image is required; more than 4 images → `400 bad_request`; a message sent while a turn runs interrupts it, #197); `POST /chats/:id/interrupt` → `204`.
  - `POST /approvals/:requestId` `{decision}` → `204`.
  - `GET /pages/:robotId` (WebSocket, #189) → `PageBridge.attach`; an id that is not 16 hex digits closes it with `4404`.
  - `GET /chats/:id/events` (WebSocket) → `AgentEvent` JSON (first messages: the events of a turn still in progress, so a reloaded page catches up).

### web/src/agent/agent-client.ts

- `class AgentClient`: typed wrappers for every route above (#173: `install(id)`, `login(id, {apiKey?})`, `cancelLogin(id)`; the integrations wrappers are removed) through Connection's `appRequest` (errors arrive as `RobotError` with the route's `code`); `external(id)`, `setExternal(id, registered)` (#180); `models(id)`, `image(chatId, name) -> Uint8Array`, `send(id, text, images?)`; `subscribe(chatId, cb, onOpen?) -> () => void` with `appSocket("/api/agent/chats/{id}/events")` (reconnects every 2 s). Event and chat types come from `core/src/agent/types.ts`.

### web/src/agent/PageBridge.tsx (#189, #191)

- `{type: "approvals", pending}` (#180) is shown by `<ExternalApprovals pending>`: one warning banner per question, "Claude Code wants to: **Run /drive.py on alice-0c85e**", **Decline** / **Allow** (`agentClient.resolve`), the arguments under **Details**. The list is cleared on every (re)connect; the app sends it again.
- `<PageBridge robotId slug subpage>`: rendered by the robot shell in app mode when the robot's id is known (laptops only, not on phones). Opens `appSocket("/api/agent/pages/<robotId>")`, sends `{type: "active"}` on open and on window `focus`, and answers requests:
  - `current_page`: slug, subpage (`twin` is reported as `robot`), the active Code tab's path (`useCodingStore`, only while the Code page is shown) and `editorSelection()`.
  - `open_page {subpage, file?}`: `navigate(subpageHref(...))`; `robot` is the `twin` route; `file` becomes `?open=<path>`.
  - `screenshot {target}`: `takeScreenshot(target)`.
  - `git_setup {setup, message}`: shows `CommitPushDialog` with `initialSetup`, `initialMessage`; folder and remote from `workspaceClient.info` / `gitStatus`.
  - `configure_wifi {ssid, password?}` (#190): password from the arguments, else from `loadSavedNetworks()`; `setupWifi`, then `restart(session, () => reconnect(robotId))`; a typed password is remembered only when the browser's "remember" choice is on (as in the dialog); a `WifiFailedError` becomes a plain sentence for its `wifiFailureReason`.
  - `robot_settings {name?}` (#190): `setName` when given, then `readConfig` → `{name, wirelessMode, wifiNetwork}`.
  - Without a session both fail with "The robot is disconnected; ask the student to reconnect it."
  - `twin_reload` (#188): `requestTwinReload(robotId)`.
  - An exception becomes the reply's `error`.

### web/src/agent/screenshot.ts (#189)

- `takeScreenshot(target: "page" | "twin"): Promise<{data, mimeType: "image/png"}>` (base64 without the `data:` prefix), at most 1600 px wide.
  - `twin`: the 3D canvas (`[data-testid="twin-canvas"] canvas`, which keeps its drawing buffer); not shown → error "Open the Robot page first (open_page with subpage robot)."
  - `page`: `html-to-image` (`toCanvas`, loaded on first use) of `document.body`, at window size with the page's background color.

### web/src/agent/AgentChat.tsx

- `<AgentChat robot: CurrentRobot>` (rendered by Site only in app mode).
- Left column (collapsible on phones; #175, no provider selector), top to bottom:
  - **Settings**: a full-width ghost row button, lucide `Settings` icon + the label "Settings"; opens `<ProviderSetup>` (set up, sign in or out, switch account). Shown as selected (`aria-pressed`) while the setup page is open.
  - **+ New chat** (primary button): creates a chat with the default agent and selects it (closing the setup page). Default agent = `localStorage["xrpcode.agent.lastProvider"]` when that agent is ready, else the first ready one in the order Codex, Claude, Antigravity. When two or more agents are ready, a chevron button joined to New chat opens a menu of the ready agents (`<ProviderLogo>` + name); picking one creates the chat with it. Every chat created stores its agent as `lastProvider`. No agent ready: New chat is disabled.
  - A divider (`border-t border-line`), then the robot's chat history (each row: the chat agent's logo, title, rename, delete). When `<ChatView>` reports a user message (`onUserMessage`), a chat still titled `"New chat"` is updated in place to the normalized first 60 characters without reloading (#192).
- Main: `<ProviderSetup>` when the setup page is open (Settings), when no agent is ready, or when the selected chat's agent is not ready (opened at that agent); else `<ChatView>` for the selected chat, or the "Start a new chat" hint. `ProviderSetup.onReady(id)` closes the setup page. No terminal/MCP section (#173).
- Effects never return a value other than a cleanup function (#174): effect bodies are blocks, not expression arrows.
- Without a robot id (never connected): "Connect the robot once to start a chat" (chats are per robot).
- The selected chat is remembered per robot with `writeLastChat(robotId, chatId)`; on load the selected chat is `readLastChat(robotId)` when it is still in the list, else the newest chat.

### web/src/agent/last-chat.ts

- `readLastChat(robotId): string | null` / `writeLastChat(robotId, chatId | null)`: `localStorage["xrpcode.agent.lastChat." + robotId]` (storage errors ignored). Shared by the Agent tab and the sidebar, so both show the same chat.
- `readLastProvider(): string | null` / `writeLastProvider(id: AgentProviderId)`: `localStorage["xrpcode.agent.lastProvider"]` (storage errors ignored). Shared by `AgentChat` and `ProviderSetup` (#178).
- `readDraft(chatId): string` / `writeDraft(chatId, text)`: `localStorage["xrpcode.agent.draft." + chatId]`, removed when `text` is empty (#200). Images are not kept.
- `readLastModel(provider): string | null` / `writeLastModel(provider, model)`: `localStorage["xrpcode.agent.lastModel." + provider]`, used for new chats of that agent (#181).

### web/src/agent/AgentSidebar.tsx

- `<AgentSidebar robot: Pick<CurrentRobot, "slug" | "robotId"> onClose()>` (decision 2026-12-03, issue #75): a narrow agent panel the robot shell shows next to any subpage except Agent, and the docs pages show next to the text for the robot used last (#195, `specs/doc.md`), on laptops in app mode only (never on phones: phones only drive and run programs).
- Header: "Agent", the chat's title, **Open full screen** (link to `subpageHref(slug, "agent")`, `Maximize2` icon), close button (`aria-label="Close agent sidebar"`) → `onClose`.
- Body: `<ChatView slug chatId onUserMessage>` for the **last opened chat only** (`readLastChat(robotId)` if `agentClient.chats(robotId)` still lists it, else the newest chat; no chat list or provider selector; updates the header title from `"New chat"` on the first user message, #192). No chat (or no robot id): "No chat yet." with a link "Start one in the Agent tab" to the Agent subpage.

### web/src/agent/ChatView.tsx

- `<ChatView slug chatId onUserMessage?>`: calls `onUserMessage(text)` when a send succeeds or a `user` event arrives on the socket (#192).
- Loading: on every socket (re)open the history is fetched while socket events are buffered, then history and buffer are folded with `reduce` (`chat-state.ts`), so a replayed turn neither duplicates nor loses events.
- Each turn (`turnsOf`) shows the user bubble (with its image thumbnails; click opens the image), the `<WorkLog>` of its steps, then the final answer as markdown (`react-markdown` + GFM), then the turn's error or "Stopped.". Text streams in live with a cursor.
- Thinking (#194): while a turn runs with nothing streaming, no running step and no pending approval, a "Thinking…" line with a spinner shows at the end (`role="status"`).
- Composer: `<Composer>`, above it the chat's policy menu ("Ask before robot actions" / "Allow robot actions for this chat", `updateChat` `policy`). A robot **Stop** is always available in the Site top bar.
- Auto-scroll to the newest event uses a block-bodied effect: `scrollIntoView` returns a Promise in current Chrome, and an effect must not return it (#174).

### web/src/agent/chat-state.ts (#179)

- `interface ViewState { events; live: string; thinking: string; running: boolean; resolved: Record<string, string> }`, `EMPTY`, `reduce(state, event)`: `delta` / `reasoning_delta` grow `live` / `thinking`; `assistant` / `reasoning` replace them; a `tool` or `file_change` with a known id updates that step in place (an empty `name` / `null` `input` keeps the earlier one); an event whose `at` is already there is not added twice; `turn_end` clears the streaming text and `running`.
- `loadHistory(events)`: folds the stored events; `running` is `false` afterwards (a turn that still runs is replayed by the socket).
- `turnsOf(state): Turn[]`, `Turn { user, steps, answer, end, running, startedAt?, endedAt? }`: a turn begins at each `user` event. `answer` = the assistant text after the last other step (for the running turn: only while no step follows it); earlier assistant texts are steps of the log.
- `groupSteps(steps)`: two or more adjacent `tool` steps become one group.
- `pendingApproval(state): boolean`: an unanswered `approval_request` in the running turn.

### web/src/agent/WorkLog.tsx (#179, modeled on WALI's)

- `<WorkLog turn slug resolved onResolve live thinking>`: a header button (`aria-expanded`) "Working for 3s" (ticks each second, spinner) / "Worked for 4m 4s" ("Worked" when the log has no times); open while the turn runs, folds once when it ends unless the user toggled it. Nothing when the turn has no steps.
- `formatDuration(ms)`: `4s`, `4m 4s`, `1h 2m`.
- Steps: an icon by kind (thinking, command, file change, web, tool), a one-line summary, a status mark (spinner, check, cross) and the input / output on expand. Tool groups read "Used 3 tools" and expand to the steps. Reasoning shows as "Thought", its text on expand; the running thought shows its text live. `file_change` links to `/(slug)/code?open=/<path>` and shows the diff.
- Approval cards show at their step: summary, details, **Allow**, **Allow for this chat**, **Decline**; an unanswered card always shows, even when the log is folded.

### web/src/agent/Composer.tsx

- `<Composer chatId provider running onSend(text, images) onStop imagesSupported>`: multiline textarea; Enter sends, Shift+Enter is a newline. The text is kept per chat with `writeDraft` (#200), cleared on send and restored when sending fails.
- While a turn runs: **Stop**, plus **Send** once there is something to send (sending interrupts the turn, #197).
- Images (#193): paste, drop, or the attach button (PNG, JPEG, WebP; at most 4 of 5 MB; others are refused with a message); thumbnails with a remove button. With `imagesSupported === false` the button is disabled with the tooltip "This agent can't read images".
- Model menu (#181): a `<select>` "Model" with `agentClient.models(provider)`; hidden while the list is empty (asked again after each turn, since Antigravity's list is known only once a session runs). The value is `chat.model`, else the default model. A change calls `updateChat(id, {model})` and `writeLastModel`. The chosen model is what the next turn uses, so the select is also the place that shows the effective model.
- Dictation (#182): a microphone button, hidden when `dictationAvailable()` is false. Words appear in the text after what was typed. Escape, Send or a second click stops it. The reason it stopped by itself shows under the text.

### web/src/agent/dictation.ts (#182, ported from WALI)

- `dictationAvailable()`: the Web Speech API exists and the page is a secure context.
- `startDictation({lang, onText(final, interim), onEnd(error: string | null)}): { stop(); cancel() }` (`cancel` drops words still being recognized): `continuous` + `interimResults`. Browsers end a session after a pause: it is restarted until `stop()`, except after 5 ends in a row without a result ("Stopped listening: no speech heard"). `not-allowed` / `service-not-allowed`, `audio-capture`, `network` and `language-not-supported` end it with a reason. `stop()` waits up to 2 s for the last words.

### web/src/agent/logos.tsx (#173)

- `<ProviderLogo id: ProviderId; size = 20; className?>`: the official marks, vendored as SVG files in `web/src/agent/logos/` from Lobe Icons (`@lobehub/icons-static-svg`, MIT; `openai.svg`, `claude-color.svg`, `antigravity-color.svg`; only the fixed `1em` size is changed to `100%` and the `<title>` removed) and inlined with a `?raw` import (no network, `aria-hidden`, `data-logo=<id>`, a sibling text label carries the name). OpenAI's mark uses `currentColor` so it follows the theme. Used only to identify the provider next to its name (nominative use); never altered or recolored beyond the monochrome variant.

### web/src/agent/ProviderSetup.tsx (#173)

Modeled on WALI's account panel: one click per step, the page checks progress by itself, no terminal and no "Check again".

- `<ProviderSetup initial?: ProviderId; providers?: ProviderInfo[]; onReady(id); onSelect?(id)>`: shows the parent's `providers` at once (#177), then polls `agentClient.providers()` every 2 s while mounted (1 s while an install or login is pending).
- Top: a heading "Connect an AI agent" and one line "Your agent runs on this computer with your own account. Pick one to set up."
- **Provider cards** (grid, 3 columns ≥ md, 1 on phones), one per provider: `<ProviderLogo size=32>`, name, one line on what you sign in with ("ChatGPT account or OpenAI API key" / "Anthropic API key" / "Google account"), and a status chip: "Ready · <account>" (green), "Update needed" (amber), "Not set up" (muted). Selecting a card (keyboard accessible, `aria-pressed`) shows its steps below, writes `xrpcode.agent.lastProvider` (#178), and calls `onSelect(id)` so New chat immediately uses that agent (or falls back to the first ready agent until it is ready); the default card (`lastProvider`, or the first ready provider if unset) shows a `"Default"` badge. The initial selection is `initial`, else the first not-ready provider.
- **Steps** of the selected provider: a vertical stepper (`StepBadge` numbers, a check when done, the current step highlighted, later steps dimmed):
  - Codex: ① **Install** — done when `installed && !needsUpdate` (shows "Codex <version> found"); else one button **Install Codex** / **Update Codex** (`agentClient.install("codex")`), while `installing` a spinner "Downloading Codex…", `installError` in red with **Try again**; `canInstall` false → "Install Codex from https://developers.openai.com/codex" link instead. ② **Sign in** — **Sign in with ChatGPT** → `agentClient.login("codex")` → `{verificationUrl, userCode}`: opens `verificationUrl` in a new tab (`window.open` on the click, so popups are allowed) and shows "Enter this code on the OpenAI page:" with the code in large monospace and a **Copy** button, a "Open the sign-in page again" link and **Cancel** (`cancelLogin`); done when `signedIn`. A small link "Use an API key instead" opens the API-key field (password input, **Save**). ③ **Ready** — "Signed in as <account>", **Start chatting** → `onReady("codex")`, and **Sign out** is not offered (Codex manages its own login).
  - Claude: ① **Install** — like Codex, but **Install Claude Code** / **Update Claude Code** (`install("claude")`, "Installing Claude Code…"); done when `installed && !needsUpdate` ("Claude Code <version> found"); `canInstall` false → link to https://docs.anthropic.com/en/docs/claude-code/setup. ② **Add your API key** — explains it is billed by Anthropic to the user, a link **Get a key** (https://console.anthropic.com/settings/keys, new tab), password field, **Save** (validation error inline). ③ **Ready** — key shown as `sk-ant-…1234`, **Remove key**, **Start chatting**.
  - Antigravity: ① **Install** — **Install Antigravity** (`install("antigravity")`, "Installing Antigravity… (about a minute)"); done when `installed`. ② **Sign in** — **Sign in with Google** → `login("antigravity")`: "Finish signing in in the browser window that opened." with **Cancel**; done when `signedIn`. ③ **Ready** — **Start chatting**.
- Below the steps, when the CLI is installed and new enough: `<ExternalAgent id name>` (#180, `ExternalAgent.tsx`), "Use in the Codex app or terminal" (Claude: "Use Claude Code with your subscription"). Explains that the user then chats in that program, not here, and that the robot's page must stay open because it asks before the robot changes or moves. One button **Add to <name>** / **Remove** with an "Added" chip; a note to start a new session; errors in red.
- When the selected provider becomes ready while the page shows its steps, step ③ appears; nothing navigates by itself.

## Tests

### tests/app/agent/pages.test.ts (#189)

- A request reaches the last active page and resolves with its reply; an error reply and a timeout become `ToolError`; no page → `ToolError`; closing the socket fails open requests; replies with unknown ids and malformed messages are ignored.

- `showApprovals` reaches every page and a page that attaches later (#180).

### tests/app/agent/external.test.ts (#180; fake `find` / `run`)

- The exact commands per agent; `registered` needs exit 0 and the current address; a failing `add` is `502` with the output; no CLI → `400 not_installed`; `remove` of a missing entry succeeds.

### tests/web/agent/page-bridge.test.tsx (#189, #191; `appSocket` mocked)

- Sends `active` on open and focus; `current_page` reports subpage, file and selection; `open_page` navigates (with `?open=`); a failing action answers with `error`; `git_setup` shows the dialog with the message. `configure_wifi` uses the remembered password, restarts, and explains failures; `robot_settings` renames and reads (#190). An `approvals` message shows a banner whose buttons call `resolve`; an empty list removes it (#180).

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
- In a chat a missing `robot` is the chat's robot and another robot is refused (#183).
- With no session a robot tool fails after 10 s with the "disconnected" text; a session that appears within the wait is used (#183, fake timers).
- `run_scratch` (#186): a file named three ways (inside the folder, from the project folder, absolute) runs with its output returned, no robot file written and the motors reset; the folder gets a `.gitignore`; a missing file, one outside the folder, one over 64 KB and a running program are refused.
- `exec_python` over 4 KB → `ToolError`.
- `robot_wiring` reads `twin.json` once and caches it.
- `twin_update` writes the changed file with a newer `updated`, updates what `robot_wiring` returns and asks the open page to reload; an impossible change writes nothing. (#188)
- There is no `write_robot_file` tool.

- `commit_and_push`: commits through a mocked `gitCommitPush`; `git_auth` asks the page for `git_setup` and fails with the explanation; without a page the text names the Code page. `current_page`, `open_page` (file only with `code`) and `page_screenshot` (an `ImageResult`) forward to the page. (#189, #191)
- `connect`, `disconnect`, `switch_transport` (`auto` → `null`) call the manager and return the new state; `configure_wifi` is refused over Wi-Fi and hides the password in the approval; `robot_settings` asks only when it renames. (#190)

### tests/app/agent/approvals.test.ts

- With no chat id, `act` tools run without a request. In a chat with policy `ask`, an `approval_request` event is emitted and the tool waits; `accept` runs it, `decline` throws `ToolError`; `accept_for_chat` sets the policy so the next call needs no approval. `stop_program` never asks. Timeout → declined (fake timers).

### tests/app/agent/mcp-server.test.ts

- With the MCP SDK `Client` and `StreamableHTTPClientTransport` against the handler mounted on a real Fastify instance on a random port: `tools/list` returns every tool of the table with `readOnlyHint` on read tools; calling `list_robots` works; calling `run_program` with `?chat=<id>` emits an approval request; a `ToolError` comes back as `isError: true`. An `ImageResult` arrives as image content (#189).

### tests/app/agent/codex-provider.test.ts (fake app-server: a Node script speaking JSON-RPC over stdio)

- `initialize` is sent first; `thread/start` carries `cwd`, `developerInstructions` and the `mcp_servers.xrpcode.url` config; deltas, command items, file changes and `turn/completed` map to the documented events; a command approval request produces an `approval_request` and the response `{decision: "accept"}` after resolution; `acceptForSession` for `accept_for_chat`; an `xrpcode` MCP approval is auto-accepted; `interrupt` sends `turn/interrupt`. `login()` sends `account/login/start {type: "chatgptDeviceCode"}` and returns `{verificationUrl, userCode}` without opening a browser; `account/login/completed` clears `loginPending`; `status()` of a Codex older than `CODEX_MIN_VERSION` reports `needsUpdate`; reasoning summaries, `model/list`, model and `localImage` input of a turn.

### tests/app/agent/codex-schema.test.ts (skipped when `codex` is not installed)

- Every method name and request field used by `CodexProvider` exists in the generated schema.

### tests/app/agent/claude-provider.test.ts (`query` mocked with a scripted message stream)

- Options contain `pathToClaudeCodeExecutable` (the found CLI), the API key and an app-private `CLAUDE_CONFIG_DIR`, the MCP server URL with the chat id, `allowedTools: ["mcp__xrpcode"]`, and `resume` with the stored session id on the second turn; no key → `ProviderNotReady`; SDK messages map to the documented events; `canUseTool` waits for the user's decision; `interrupt` aborts the controller; thinking events, model, image blocks, the cached model list.

### tests/app/agent/secrets.test.ts and chats.test.ts

- `safeStorage` mocked: set/get/delete; unavailable encryption → `412`; the key never appears in logs or in `GET /providers`.
- Chat history round trip (deltas not stored), list order, default title, `update` of `policy`.

### tests/app/agent/spawn-cli.test.ts

- `findCli` finds a `.cmd` on a Windows-style `PATH` with `PATHEXT` (mocked fs and platform) and uses the override first; falls back to `appBinDir()` and, for `agy`, the installer default paths.
- `findCodex` prefers a new-enough copy over an older one found first, and returns the old one (to report `needsUpdate`) when none is new enough (`cliVersion` mocked).

### tests/app/agent/installers.test.ts (#173; mocked `fetch`, `spawn`, temp `dataDir`)

- `codexAssetName` for the four supported platform/arch pairs and `null` for others; `compareVersions`.
- `installCodex` on win32: picks the right asset from a fake release JSON, writes `appBinDir()/codex.exe`, replaces an existing file; a release without the asset → `502 install_failed`; two concurrent calls share one download. On darwin: extracts with `tar` (spawn mocked to drop a file) and sets mode `0o755`.
- `cliVersion` runs an unchanged file only once (#177).
- `installAntigravity` and `installClaudeCode`: the exact PowerShell / bash command lines; `agy update` when already installed; non-zero exit → `install_failed` with the output tail.

### tests/app/agent/antigravity-provider.test.ts (#171; fake ACP agent: a Node script speaking JSON-RPC over stdio)

- `initialize` first with protocol version 1 and fs/terminal capabilities off; `session/new` carries `cwd` and the http `xrpcode` MCP server when the agent advertises `mcpCapabilities.http`; the first prompt starts with the instructions block.
- `agent_message_chunk` deltas, `tool_call` / `tool_call_update` and the `end_turn` result map to `delta`, `tool`, `assistant`, `turn_end done`; `cancelled` → `interrupted`; thoughts → `reasoning`; text before a tool call is its own `assistant` event; models and `session/set_model` (#181); image blocks (#193).
- A permission request for a shell command emits `approval_request` and answers the `allow_once` option after `accept`, `allow_always` after `accept_for_chat`, `reject_once` after `decline`; one for an `xrpcode` tool is answered `allow_once` without an event. `interrupt` sends `session/cancel`.
- `status` maps `agy login --status` exit 0/1 to `signedIn` (spawn mocked); not signed in → `send` throws `ProviderNotReady`.

### tests/app/agent/api.test.ts (`fastify.inject`)

- `projectInstructions`: the three files in order, copies once, nothing without files. (#184)
- Every route's shape (including `POST /providers/:id/install` → `202` and `400 not_installable` for Claude, and the Codex login returning `{verificationUrl, userCode}`); a second message while a turn runs interrupts it and then runs (#197); images are stored, served and passed to the provider (#193); models list and `PATCH` `model` (#181); the events WebSocket replays the current turn to a late subscriber.

### tests/web/agent/chat-state.test.ts and dictation.test.ts

- `reduce` merges tool results, ignores replayed events, streams reasoning; `turnsOf` splits steps and answer; `groupSteps`; `formatDuration`.
- Dictation: words, restart after an early end, the limit without speech, blocked microphone, stop.

### tests/web/agent/agent-chat.test.tsx (mocked `AgentClient`)

- The chat stored by `writeLastChat` is selected on load when still listed; choosing another chat stores it.
- `AgentSidebar`: shows `ChatView` for the stored last chat, falls back to the newest chat, shows "No chat yet." with a link to `/robot/<slug>/agent` when there is none, and the close button calls `onClose`.
- `ProviderSetup` (#173, #178): three cards with logos and status chips; selecting a card writes `xrpcode.agent.lastProvider`, shows a `"Default"` badge on it, and makes New chat use it when ready (falling back to the first ready agent if not ready); Install calls `install(id)` and shows the spinner while `installing`; Codex sign-in shows the returned user code and opens the verification URL; Claude's Save calls the API-key route; a ready provider shows **Start chatting**, which calls `onReady`. No terminal/MCP section is rendered.
- Not-ready providers show `ProviderSetup`; deltas render live and are replaced by the final message; approval buttons call `resolve` with the right decision; Stop calls `interrupt`; a `file_change` card links to the Code subpage with `?open=`; sending the first message in a `"New chat"` updates its title in the list without reloading (#192).
- Turns: replayed events are not doubled, "Thinking…", the work log folds at the end, an open approval stays visible. Composer: send while running, a rejected message is put back, drafts, pasted images, model and policy menus.

## Implementation notes (as built)

- Bundling: `app/package.json` build adds `--loader:.md=text` (for `instructions.md`) and `--external:@anthropic-ai/claude-agent-sdk`. Tests importing the bridge mock `instructions.md`.
- `ApprovalBroker.onRequest` also emits `approval_resolved` once the user answers; `ConsoleLog` subscribes to both `onConsole` and `onRunOutput` (run output is not on `onConsole`).
- `AgentProvider` has `onStatus(cb)` for readiness changes (Codex `account/login/completed`); `login` / `cancelLogin` are on `CodexProvider` and `AntigravityProvider` (#171). A send to a running chat interrupts the turn first (#197).
- The bridge and tools code against local port types for `ConnectionManager` / `WorkspaceManager`, not the concrete classes.
- `core` adds `cutEventText(text)`; `ChatDetail` and `ApprovalDecision` (`IntegrationsInfo` removed in #173) are exported from `core/src/agent/types.ts`.
- Web: `web/src/agent/agent-client.ts` (`agentClient`), `AgentChat`, `ChatView`, `ProviderSetup` (`TerminalSetup` removed in #173); `remark-gfm` added to `web/package.json`. Codex `file_change` paths are passed unchanged to `?open=`.
