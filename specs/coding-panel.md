# Coding Panel

The `/(slug)/code` subpage: file manager, Python editor (CodeMirror 6), Blockly editor (reusing the official XRP blocks), console, and Run/Stop. In the local app it also keeps a **local workspace mirror** of each robot that agents can edit.

Decisions (2026-11-20, issue #12):

- The **robot filesystem is the source of truth** (as in the official IDE).
- **App mode**: each robot also has a local workspace folder `~/XRPCode/<slug>/`. The editor edits the local copy; saving uploads that file when the robot is connected; **Upload all** / **Pull** sync explicitly, with hash checks that detect conflicts. Agents edit the same folder.
- **Browser mode** (no app, or robot page): the editor edits robot files directly; unsaved edits are kept as drafts in IndexedDB.
- Editor: CodeMirror 6. Blockly: the official XRPCode block definitions, Python generators and toolbox, loaded unchanged from the `XRPCode/` submodule (the repo is GPL-3.0).
- Minimal robot rule (`specs/xrp-local.md`): directories are listed lazily, hashes are computed only on explicit sync, nothing is polled.

## Relevant code

Website (`web/src/coding/`):

- `web/src/coding/CodingPanel.tsx` (page component: layout, toolbar)
- `web/src/coding/store.ts` (`useCodingStore`: open tabs, console buffer, per robot; survives subpage navigation)
- `web/src/coding/file-source.ts` (`FileSource` interface, `RobotFileSource`, `WorkspaceFileSource`)
- `web/src/coding/workspace-client.ts` (client for the app's `/api/workspace`)
- `web/src/coding/drafts.ts` (IndexedDB drafts)
- `web/src/coding/blocks-format.ts` (read/write the official `.blocks` file format)
- `web/src/coding/FileTree.tsx` (file manager)
- `web/src/coding/EditorTabs.tsx` (tab strip)
- `web/src/coding/PythonEditor.tsx` (CodeMirror 6)
- `web/src/coding/python-completions.ts` (XRPLib completions)
- `web/src/coding/BlocklyEditor.tsx` (Blockly workspace)
- `web/src/coding/blockly-setup.ts` (loads the vendored official blocks)
- `web/src/coding/Console.tsx` (xterm.js console)
- `web/src/coding/ConflictDialog.tsx` (local vs robot diff)
- `web/src/coding/run.ts` (`runFile`: save/upload then run)
- `web/scripts/vendor-xrp-blockly.mjs` (wraps the official Blockly files as ES modules)
- `web/src/vendor/xrp-blockly/` (generated; not committed)
- `scripts/gen_xrplib_completions.py` → `web/src/coding/xrplib-completions.json` (committed, regenerated when the submodule moves)

Local app (`app/xrpcode_app/workspace/`):

- `app/xrpcode_app/workspace/types.py` (`FileStatus`, `SyncState`, `SyncResult`)
- `app/xrpcode_app/workspace/snippets.py` (robot walk and hash snippets)
- `app/xrpcode_app/workspace/syncdb.py` (`.xrpcode/sync.json`)
- `app/xrpcode_app/workspace/workspace.py` (`Workspace`: one robot's mirror)
- `app/xrpcode_app/workspace/manager.py` (`WorkspaceManager`)
- `app/xrpcode_app/workspace/api.py` (`build_router`)

Tests: `tests/web/coding/*.test.ts(x)`, `tests/app/workspace/test_*.py`.

## Imports

- `RobotSession` (both languages), `RobotSummary`, `DirEntry`, `RobotBusyError`, `ConnectionError`, `formatSlug` / `format_slug` from Connection.
- `useConnection()` from Connection (`mode`, `AppClient` base URL `APP_BASE_URL`).
- `ConnectionManager.session(robot_id)`, `ConnectionManager.add_listener` and `ConnectionManager.summaries()` from Connection (app side).
- `CurrentRobot` from Site (`robot` prop), `useTheme()` from Site.
- `paths.workspaces_dir()` from App shell.

## Implementations

### Shared rules

- Robot paths are absolute POSIX paths (`/main.py`, `/lib/foo.py`). Workspace paths are the same paths relative to the workspace root (`main.py`, `lib/foo.py`).
- **Synced scope**: all robot files except `/lib/XRPLib/**`, `/lib/ble/**`, `/lib/xrpcode/**`, `/boot.py` (system files owned by the official library and XRP local). Other files under `/lib/` are synced. Local files and folders whose name starts with `.` are never uploaded.
- Text files are UTF-8. Files that are not valid UTF-8 open read-only with "Binary file (N bytes)" and can be downloaded, not edited.
- Max editable file size: 256 KB (larger files: download only).
- File types: `.py` → Python editor; `.blocks` → Blockly editor; `.json`, `.txt`, `.md`, `.csv` → plain-text CodeMirror; others → binary view.

### web/src/coding/blocks-format.ts

The official format (`XRPCode/js/main.js`, save and open): the generated Python, then a timestamp comment, then the workspace JSON on one comment line, so the robot can run a `.blocks` file directly as Python.

- `const BLOCKS_MARKER = "##XRPBLOCKS "`.
- `serializeBlocks(python: string, workspaceJson: string, now = new Date()): string`: `python + "\n\n\n## " + timestamp(now) + "\n" + BLOCKS_MARKER + workspaceJson`. `timestamp(d)` is the official `getTimestamp()` format in local time: `[YYYY-MM-DD HH:MM:SS]`, e.g. `[2026-11-20 17:05:09]`.
- `parseBlocks(text: string): { workspaceJson: string | null }`: the text after the last `BLOCKS_MARKER`; `null` if the marker is missing. Also accepts a bare JSON file starting with `{"blocks":{` (the oldest official format).

### web/scripts/vendor-xrp-blockly.mjs and web/src/coding/blockly-setup.ts

- Pinned `blockly@10.4.3` (the official code targets Blockly 10's global API: `Blockly.Blocks[...]`, `Blockly.Python[...]`, `ORDER_*`).
- The script reads, from `XRPCode/js/`: `xrp_blocks.js`, `xrp_blocks_python.js`, `xrp_blockly_toolbox.js` (beta), `xrp_blockly_toolbox1.js` and `nonbeta_blocks.js` / `nonbetaConfig.js` (non-beta / RP2350 additions). For each it writes `web/src/vendor/xrp-blockly/<name>.mjs` = `export function install(Blockly) { const PY = Blockly.Python; <original source with any top-level ES import/export lines removed> ; return <exported names> }`. The original files are never modified. It fails the build if a file is missing (submodule not checked out).
- `blockly-setup.ts`:
  - `loadXrpBlockly(model: "beta" | "nonbeta"): Promise<{ Blockly; toolbox }>`: imports `blockly` and `blockly/python`, sets `Blockly.Python = pythonGenerator` (compatibility alias), calls the vendored `install` functions in the official order (blocks, python generators, then the non-beta additions when `model === "nonbeta"`), and returns the toolbox JSON/XML the official code builds.
  - `boardKind(info: RobotInfo | null): "beta" | "nonbeta"`: `"beta"` if `info.model` contains `"RP2040"` or `"Pico W"`; else `"nonbeta"`. Without a robot: the last value in `localStorage["xrpcode.boardKind"]`, default `"nonbeta"`.
- Themes: Blockly `Themes.Classic` in light mode, a dark theme in dark mode (`useTheme().resolved`).

### web/src/coding/file-source.ts

- `interface FileSource { readonly kind: "robot" | "workspace"; list(path: string): Promise<DirEntry[]>; read(path: string): Promise<Uint8Array>; write(path: string, data: Uint8Array): Promise<void>; rename(src: string, dst: string): Promise<void>; remove(path: string): Promise<void>; mkdir(path: string): Promise<void>; }`.
- `class RobotFileSource implements FileSource`: forwards to `RobotSession` (`listDir`, `readFile`, `writeFile`, …). Directory removal removes children first (depth-first, one `remove` per entry).
- `class WorkspaceFileSource implements FileSource`: forwards to `WorkspaceClient` for one robot id.
- `fileSourceFor(mode, robot): FileSource | null`: app mode with a known `robotId` → `WorkspaceFileSource`; browser/robot-page mode with a session → `RobotFileSource`; otherwise `null` (the panel shows "Connect to see the robot's files").

### web/src/coding/workspace-client.ts

- `class WorkspaceClient(base = APP_BASE_URL)`, all calls under `/api/workspace/{robotId}`:
  - `info(robotId) -> {path: string, robotConnected: boolean}`, `list/read/write/rename/remove/mkdir` (local files), `status(robotId, refresh = false) -> FileStatus[]`, `pull(robotId, paths?: string[]) -> SyncResult`, `upload(robotId, paths?: string[], force = false) -> SyncResult`, `openFolder(robotId)`.
  - `subscribe(robotId, cb: (e: WorkspaceEvent) => void): () => void` over `WS /api/workspace/{robotId}/events`; reconnects every 2 s. `WorkspaceEvent = {type: "changed", paths: string[]} | {type: "status", files: FileStatus[]}`.
  - Types mirror the Python types (camelCase).

### web/src/coding/drafts.ts

- IndexedDB database `xrpcode`, store `drafts`, key `[robotKey, path]` (`robotKey` = robot id, or `summaryKey` while unidentified).
- `saveDraft(robotKey, path, text, baseText)` (debounced 500 ms by the caller), `loadDraft(robotKey, path) -> {text, baseText, savedAt} | null`, `deleteDraft(robotKey, path)`, `listDrafts(robotKey)`.
- Used in all modes for unsaved buffers. On opening a file with a draft whose `baseText` equals the current file content, the draft is restored silently; if the file changed meanwhile, the user chooses "Restore my unsaved changes" or "Discard".

### web/src/coding/store.ts

- `useCodingStore` (zustand), keyed by robot key, so tabs and console output survive switching subpages:
  - `tabs: Tab[]` where `Tab = {path; kind: "python" | "blocks" | "text" | "binary"; text: string; savedText: string; dirty: boolean}`, `activePath`.
  - `console: string[]` ring of the last 5000 lines (rendered into xterm when the Console mounts).
  - Actions: `openFile(path)`, `closeTab(path)`, `setText(path, text)`, `markSaved(path, text)`, `renameTab(old, new)`, `appendConsole(bytes)`.
- Console bytes are appended by a subscription made once per robot session (`session.onConsole`), started when the session appears in the store, not by the Console component.

### web/src/coding/CodingPanel.tsx

- `<CodingPanel robot: CurrentRobot>`.
- Layout (desktop): file tree on the left (resizable, 240 px default), editor tabs in the center, console at the bottom (resizable, 30% default). Below 768 px: tree in a slide-over drawer, console as a toggle under the editor.
- Toolbar: **New file**, **New blocks file**, **Save** (Ctrl/Cmd+S), **Run** (F5) / **Stop** (shown while running), and in app mode **Upload all**, **Pull**, **Open folder**, and the sync summary ("3 files to upload", "1 conflict").
- URL query `?open=<robot path>` (used by Control Panel's "Edit layout"): opens that file as a tab on mount (creating an empty tab if the file does not exist yet), then removes the parameter with `router.replace`.
- While `robot.session` is `null` in app mode, files can still be edited and saved locally (Save then only writes locally; Run is disabled with "Connect the robot to run").

### web/src/coding/FileTree.tsx

- `<FileTree source: FileSource; statuses?: Map<string, FileStatus>; onOpen(path)>`.
- Lists `/` on mount and each folder when first expanded (no recursive listing). **Refresh** re-lists the expanded folders.
- Context menu: New file, New folder, Rename, Delete (confirm), Download (to the computer), Upload from computer (file picker or drag-and-drop onto a folder; files ≤ 1 MB each), and in app mode "Upload to robot" / "Get robot version" for one file.
- System folders (`/lib/XRPLib`, `/lib/ble`, `/lib/xrpcode`) are shown greyed and read-only, collapsed.
- App mode: each file shows its `FileStatus.state` as a badge (see `types.py`).
- Free space: a footer "x KB free" from `session.exec("import os;s=os.statvfs('/');print(s[0]*s[3])")`, read once on connect and after uploads (one tiny command).

### web/src/coding/PythonEditor.tsx and python-completions.ts

- CodeMirror 6 with `@codemirror/lang-python`, line numbers, bracket matching, indentation with 4 spaces, search, `oneDark` in dark mode. Mobile-friendly default keymap.
- `python-completions.ts`: a completion source from `xrplib-completions.json` (`{modules: {name: {classes: {name: {doc, methods: {name: {signature, doc}}}}, functions: {...}}}}`): after `from XRPLib.` complete module names; after `<Class>.` / `<instance>.` complete methods (instance types are guessed from `x = Class.get_default_...()` and `x = Class(` assignments in the current file only). Plus Python keywords and builtins. No server, no robot traffic.
- `scripts/gen_xrplib_completions.py`: parses `XRPCode/lib/XRPLib/*.py` with `ast` and writes the JSON (first docstring line only, signatures with defaults, sorted keys).

### web/src/coding/BlocklyEditor.tsx

- `<BlocklyEditor text onChange boardKind>`: injects Blockly with the toolbox from `loadXrpBlockly(boardKind)`, loads `parseBlocks(text).workspaceJson` with `Blockly.serialization.workspaces.load`, and on every workspace change (debounced 300 ms) calls `onChange(serializeBlocks(pythonGenerator.workspaceToCode(ws), JSON.stringify(save(ws))))`.
- A toggle shows the generated Python read-only beside the blocks.
- **Convert to Python**: creates `<name>.py` with the generated Python and opens it (the official "convert" behavior; the `.blocks` file is kept).

### web/src/coding/Console.tsx

- xterm.js with the fit addon. On mount writes the store's buffer; then appends live output. Keystrokes → `session.consoleWrite` (Ctrl-C is sent as `0x03`, which stops a running program on USB/Wi-Fi like the official IDE).
- Buttons: **Clear**, **Copy all**. Disabled input while `session` is null.

### web/src/coding/run.ts

- `runFile(robot, tab, mode): Promise<void>`:
  1. Save the tab (see Save below).
  2. App mode: `upload(robotId)` of all locally changed files (so imported modules are current). If the result has conflicts, open `<ConflictDialog>` and stop; the user resolves and presses Run again.
  3. `session.run("/" + path, bytes => store.appendConsole(bytes))`. While it runs, the toolbar shows Stop (→ `session.stop()`).
  - If `session.running` is already true, Run is disabled.
  - `RobotBusyError` from another client → message "The robot is busy (another device is controlling it)".
- Run does not change the robot's run-on-boot file (`/law.py` in the official IDE); see issue "Run on boot parity".

### Save

- Browser mode: `RobotFileSource.write(path, text)`; on success `markSaved` and `deleteDraft`.
- App mode: `WorkspaceFileSource.write` (local), then if the robot is connected `upload(robotId, [path])`. A conflict opens `<ConflictDialog>`; the local save is kept either way.

### web/src/coding/ConflictDialog.tsx

- Shows local vs robot side by side with `@codemirror/merge` (robot content fetched with `session.readFile` only when the dialog opens). Actions: **Keep mine** (`upload(robotId, [path], force=true)`), **Use robot version** (`pull(robotId, [path])` and reload the tab), **Cancel**.

### app/xrpcode_app/workspace/types.py

- `SyncState = Literal["synced", "local_changed", "robot_changed", "conflict", "local_only", "robot_only", "unknown"]`.
  - Computed from three hashes: `local` (current local file), `robot` (last robot scan), `base` (content at the last successful pull/upload).
  - `synced`: local == robot. `local_changed`: robot == base ≠ local. `robot_changed`: local == base ≠ robot. `conflict`: all three differ (or base missing and local ≠ robot). `local_only` / `robot_only`: missing on one side (and not deleted on the other since base; deletions are not synced in v1, see below). `unknown`: no robot scan yet.
- `@dataclass FileStatus(path: str, state: SyncState, local_size: int | None, robot_size: int | None)`.
- `@dataclass SyncResult(done: list[str], conflicts: list[str], errors: dict[str, str])`.
- `to_json()` methods with camelCase keys.

### app/xrpcode_app/workspace/snippets.py

MicroPython strings for the robot (output rules of Connection's snippets: one compact line per item, < 160 characters, for Bluetooth).

- `snippet_walk(root="/", skip=SYSTEM_PATHS)`: prints `path\tsize` for every file under `root`, recursively with `os.ilistdir`, skipping the system paths.
- `snippet_hash(paths: list[str])`: for each path prints `path\t<sha256 hex>` (reads in 512-byte chunks with `hashlib.sha256`; prints `path\t-` if missing). Called only for files whose size equals the base size (a size difference already proves a change), so the robot hashes as little as possible.

### app/xrpcode_app/workspace/syncdb.py

- `.xrpcode/sync.json` inside the workspace: `{"version": 1, "robot_id": "<id>", "files": {"<path>": {"base": "<sha256>", "size": n, "robot_hash": "<sha256>|null", "robot_size": n|null}}, "robot_scanned_at": <unix s>|null}`.
- `SyncDb(path)`: `load()`, `save()` (atomic), `set_base(path, sha, size)`, `set_robot(path, sha|None, size|None)`, `forget(path)`.

### app/xrpcode_app/workspace/workspace.py

- `class Workspace`
  - `__init__(self, root: Path, robot_id: str, session_getter: Callable[[], RobotSession | None])`.
  - Local file ops on `root`: `list(path)`, `read(path)`, `write(path, data)` (atomic), `rename`, `remove`, `mkdir`. Paths are validated: no `..`, no absolute paths, not under `.xrpcode/`.
  - `async scan_robot() -> None`: one `snippet_walk` on the robot, then `snippet_hash` for the files whose robot size equals the base size, then stores the results in `SyncDb`. Raises `RobotBusyError` while a program runs.
  - `status(refresh: bool = False) -> list[FileStatus]`: local hashes (cached by `(mtime, size)`), robot data from the last scan; `refresh=True` calls `scan_robot()` first.
  - `async pull(paths: list[str] | None = None) -> SyncResult`: `None` = every file whose state is `robot_changed` or `robot_only` (never overwrites `local_changed` or `conflict` files; those are listed in `conflicts`). Reads with `session.read_file`, writes locally, sets base.
  - `async upload(paths: list[str] | None = None, force: bool = False) -> SyncResult`: `None` = every `local_changed` / `local_only` file. Before writing a file, re-hashes that one robot file (one `snippet_hash`) unless the scan is < 5 s old; if it differs from base and `force` is false → `conflicts`. Writes with `session.write_file` (atomic on the robot), creates parent folders with `mkdir`, sets base and robot hash.
  - Deletions are not propagated in v1: deleting locally or on the robot makes the file `robot_only` / `local_only`; the UI offers "Delete on robot too" / "Delete locally too" explicitly from the file menu.
  - `watch()`: `watchfiles.awatch(root)` task; emits `changed` events (ignoring `.xrpcode/`), so files written by an agent appear in the browser at once.
- First creation: when a workspace folder is created for a robot that has files, the app does an initial `pull()` the first time the robot is connected (all files are `robot_only`, so nothing local is overwritten).

### app/xrpcode_app/workspace/manager.py

- `class WorkspaceManager`
  - `__init__(self, connections: ConnectionManager, root: Path)`.
  - `workspace(robot_id: str) -> Workspace`: folder `root / format_slug(name, short_id)`, found through `.xrpcode/sync.json`'s `robot_id` (so a renamed robot keeps its folder; the folder is renamed to the new slug when no other folder has that name).
  - Listens to connection events: on the first connect of a robot with no workspace, creates the folder and schedules the initial pull.
  - `path(robot_id) -> Path`.

### app/xrpcode_app/workspace/api.py

- `build_router(manager: WorkspaceManager) -> APIRouter`, mounted at `/api/workspace`. Errors as in Connection's API (`409` busy, `404` unknown robot, `400` invalid path).
  - `GET /{robot_id}` → `{path, robotConnected}`.
  - `GET /{robot_id}/files?path=` → `DirEntry[]`; `GET|PUT|DELETE /{robot_id}/file?path=`; `POST /{robot_id}/rename` `{src, dst}`; `POST /{robot_id}/mkdir` `{path}`.
  - `GET /{robot_id}/status?refresh=0|1` → `FileStatus[]`.
  - `POST /{robot_id}/pull` `{paths?}` → `SyncResult`; `POST /{robot_id}/upload` `{paths?, force?}` → `SyncResult`.
  - `POST /{robot_id}/open-folder` → opens the folder in the OS file manager.
  - `WS /{robot_id}/events` → `WorkspaceEvent` JSON.

## Tests

### tests/web/coding/blocks-format.test.ts

- `parseBlocks(serializeBlocks(py, json))` returns `json`; a file containing the marker twice uses the last; a bare `{"blocks":{...}}` file parses; plain Python returns `null`.
- A `.blocks` file saved by the official IDE (fixture copied from `XRPCode/lib/XRPExamples/gamepad_example.blocks`) parses.

### tests/web/coding/blockly-setup.test.ts

- `loadXrpBlockly("nonbeta")` registers every block type used in the gamepad example fixture, and generating Python for that workspace succeeds and imports `XRPLib`.
- `boardKind` for RP2040 / RP2350 model strings.

### tests/web/coding/file-source.test.ts

- `RobotFileSource` against Connection's `FakeRobot`: write/read/rename/remove round trip; removing a folder removes its children first.

### tests/web/coding/store.test.ts

- Tabs and console buffer persist across unmounting `CodingPanel`; the console ring keeps the last 5000 lines.

### tests/web/coding/drafts.test.ts (fake-indexeddb)

- Save/load/delete; a draft whose base differs from the current file is reported as stale.

### tests/web/coding/coding-panel.test.tsx

- Browser mode: Save writes to the robot and clears the draft; Run saves, then calls `session.run` with the absolute path; Stop calls `session.stop`.
- App mode: Save writes locally and calls `upload` with the path; a conflict result opens the dialog; Run uploads all changed files before `run`.
- No session in app mode: Save works, Run is disabled.

### tests/app/workspace/test_state.py

- Table test of the state rules for every combination of local/robot/base presence and equality.

### tests/app/workspace/test_workspace.py (FakeRobot, `tmp_path`)

- Initial pull copies all non-system robot files and none of `/lib/XRPLib`, `/lib/ble`, `/lib/xrpcode`, `/boot.py`.
- `scan_robot` hashes only files whose size equals the base size (asserted by counting `snippet_hash` paths).
- Local edit → `local_changed` → `upload()` writes it and the state becomes `synced`. Robot edit → `robot_changed` → `pull()`. Both edited → `conflict`; `upload()` refuses; `upload(force=True)` overwrites.
- Path validation rejects `../x`, `/etc/passwd`, `.xrpcode/sync.json`.
- `scan_robot` while a program runs raises `RobotBusyError`.
- Snippet output lines stay < 160 characters for paths up to 90 characters.

### tests/app/workspace/test_manager.py

- The folder name is the slug; after a rename the same workspace is found by `robot_id` and the folder is renamed.

### tests/app/workspace/test_api.py

- Every route returns the documented shape; a local file written directly to disk produces a `changed` event on the WebSocket within 2 s.
