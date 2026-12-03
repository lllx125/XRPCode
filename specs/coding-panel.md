# Coding Panel

The `/(slug)/code` subpage: file manager, Python editor (Monaco + Pyright, reused from XRPWeb), Blockly editor (XRPWeb's blocks, toolbox, plugins), drivers installer, ZIP backup/restore, console, and Run/Stop. In the local app it also keeps a **local workspace mirror** of each robot that agents can edit.

Decisions (2026-11-20, issues #12 and #20):

- The **robot filesystem is the source of truth** (as in the official IDE).
- **App mode**: each robot also has a local workspace folder `~/XRPCode/<slug>/`. The editor edits the local copy; saving uploads that file when the robot is connected; **Upload all** / **Pull** sync explicitly, with hash checks that detect conflicts. Agents edit the same folder.
- **Browser mode** (no app): the editor edits robot files directly; unsaved edits are kept as drafts in IndexedDB.
- **No coding on phones** (decision 2026-11-20, issue #23): the panel targets computers and tablets. It is not part of the phones' robot-page bundle; phones run existing programs from the Control Panel's file dropdown.
- **Reuse XRPWeb** (`Open-STEM/XRPWeb`, GPL-3.0): the Monaco editor with the in-browser Pyright language server and its stub bundles, the Blockly 12 blocks / Python generators / toolbox / locales, the block plugin system, the drivers catalog. Files that work unchanged are vendored unchanged (only import paths are rewritten); files tied to XRPWeb's managers (`AppMgr`, `EditorMgr`, `CommandToXRPMgr`) are ported: their logic is kept, the glue is ours.
- **No Google Drive** (user decision): XRPWeb's Drive storage and Drive backup are replaced by ZIP backup/restore to the computer.
- **Official parity** (XRPWeb File / View menus and file tree): New File (Python or Blockly), Upload Files, Export to PC, Save, Save As, Copy, New Folder, Rename, Delete, storage bar, View Python, Convert to Python, font size +/−, drivers, 3rd-party block plugins, power check before Run, save all before Run. AI Buddy is replaced by the Agent module. Run-on-boot (XRPWeb rewrites `/main.py` on every Run) is issue #19.
- Minimal robot rule (`specs/xrp-local.md`): directories are listed lazily, hashes are computed only on explicit sync, nothing is polled, all language and block tooling runs in the browser.

## Relevant code

Vendored from XRPWeb (`web/scripts/vendor-xrpweb.mjs`; generated, not committed):

- `web/src/vendor/xrpweb/blockly/xrp_blocks.js`, `xrp_blocks_python.js`, `xrp_blockly_configs.ts` (from XRPWeb `src/components/blockly/`)
- `web/src/vendor/xrpweb/blockly/blockly-locales.ts`, `blockly-global.ts` (from XRPWeb `src/utils/`)
- `web/public/xrpweb/stdlib-source-with-typeshed-pyi.zip`, `web/public/xrpweb/plugins/**`, `web/public/xrpweb/drivers/**` (from XRPWeb `public/`)
- `web/xrpweb.json` (committed: `{repo: "Open-STEM/XRPWeb", commit: "<sha>"}`, the pinned source commit; initially `deeeca6`, full sha)

Website (`web/src/coding/`):

- `web/src/coding/CodingPanel.tsx` (page component: layout, toolbar, menus)
- `web/src/coding/store.ts` (`useCodingStore`: open tabs, console buffer, font size, per robot; survives subpage navigation)
- `web/src/coding/file-source.ts` (`FileSource` interface, `RobotFileSource`, `WorkspaceFileSource`)
- `web/src/coding/file-ops.ts` (copy, save-as, upload-from-PC, export-to-PC, walk)
- `web/src/coding/workspace-client.ts` (client for the app's `/api/workspace`)
- `web/src/coding/drafts.ts` (IndexedDB drafts)
- `web/src/coding/blocks-format.ts` (read/write the official `.blocks` file format)
- `web/src/coding/FileTree.tsx` (file manager + storage bar)
- `web/src/coding/EditorTabs.tsx` (tab strip)
- `web/src/coding/dialogs/NewFileDialog.tsx`, `SaveAsDialog.tsx`, `CopyFileDialog.tsx`, `NewFolderDialog.tsx`, `UploadFilesDialog.tsx`, `ViewPythonDialog.tsx`, `ConfirmDialog.tsx` (ported from XRPWeb `components/dialogs/newfiledlg.tsx`, `filesaveasdlg.tsx`, `copyfiledlg.tsx`, `create-node-dlg.tsx`, `uploadfiledlg.tsx`, `view-pythondlg.tsx`, `confirmdlg.tsx`)
- `web/src/coding/monaco/setup.ts` (`ensureMonacoInitialized`, ported from XRPWeb `components/MonacoEditor.tsx`)
- `web/src/coding/monaco/lsp-client.ts` (Pyright worker + language client, ported from XRPWeb `components/lsp-client.ts`)
- `web/src/coding/PythonEditor.tsx` (Monaco editor component; also used for plain-text files)
- `web/src/coding/blockly/setup.ts` (`loadXrpBlockly`, themes, `blocklyToPython`)
- `web/src/coding/blockly/plugins.ts` (`PluginManager`, ported from XRPWeb `managers/pluginmgr.ts`)
- `web/src/coding/BlocklyEditor.tsx` (Blockly workspace, ported from XRPWeb `components/blockly.tsx`)
- `web/src/coding/drivers.ts` and `web/src/coding/dialogs/DriversDialog.tsx` (ported from XRPWeb `components/dialogs/driver-installs.tsx`)
- `web/src/coding/backup.ts` and `web/src/coding/dialogs/BackupDialog.tsx`, `RestoreDialog.tsx` (ZIP backup/restore; replaces XRPWeb's Drive `backupdlg.tsx` / `restoredlg.tsx`)
- `web/src/coding/Console.tsx` (xterm.js console)
- `web/src/coding/Splitter.tsx` (`Splitter` drag handle and `useStoredSize`, used by the layout)
- `web/src/coding/ConflictDialog.tsx` (local vs robot diff)
- `web/src/coding/run.ts` (`runFile`: power check, save all, upload, run)
- `web/src/coding/xrpweb-url.ts` (`xrpwebAssetUrl`)
- `web/scripts/vendor-xrpweb.mjs`

Shared (`core/src/workspace/`, part of `@xrpcode/core`):

- `core/src/workspace/types.ts` (`SyncState`, `FileStatus`, `SyncResult`, `WorkspaceEvent`, `syncState()`: the types and the state rule used by both the app and the website)

Local app (`app/src/workspace/`, TypeScript):

- `app/src/workspace/snippets.ts` (robot walk and hash snippets)
- `app/src/workspace/syncdb.ts` (`SyncDb`: `.xrpcode/sync.json`)
- `app/src/workspace/workspace.ts` (`Workspace`: one robot's mirror)
- `app/src/workspace/manager.ts` (`WorkspaceManager`)
- `app/src/workspace/api.ts` (`workspaceRoutes`)
- `app/src/workspace/index.ts` (re-exports `WorkspaceManager` and `Workspace` for the App shell's lazy import)

Tests: `tests/core/workspace/*.test.ts`, `tests/web/coding/*.test.ts(x)`, `tests/e2e/coding-editor.spec.ts`, `tests/app/workspace/*.test.ts`.

## Imports

- `RobotSession`, `RobotSummary`, `RobotInfo`, `DirEntry`, `RobotError`, `RobotBusyError`, `formatSlug`, `SYSTEM_PATHS`, `isSystemPath` from Connection (`@xrpcode/core`).
- `useConnection()` (`mode`), `appRequest`, `appSocket` from Connection (website).
- `boardIdFor(info)`, `checkPower(session)`, `<PowerDialogs>`, `firmwareLoaderUrl(path)` from Robot setup (`web/src/robot-setup/`).
- `ConnectionManager.session(robotId)`, `ConnectionManager.addListener`, `ConnectionManager.onSession` and `ConnectionManager.summaries()` from Connection (app side, `app/src/connection/manager.ts`).
- `CurrentRobot` from Site (`robot` prop), `useTheme()`, `i18n` (the i18next instance) and `useTranslation()` from Site (`web/src/site/i18n.ts`).
- `workspacesDir()` (`app/src/paths.ts`), `readJsonFile`, `writeJsonFile`, `writeFileAtomic` (`app/src/json-file.ts`) and `HttpError` (`app/src/errors.ts`) from App shell.
- External (versions pinned to XRPWeb's lockfile): `monaco-editor` = `npm:@codingame/monaco-vscode-editor-api@11.1.2` and the `@codingame/monaco-vscode-*` 11.1.2 packages XRPWeb uses, `monaco-languageclient@9.1.0`, `@typefox/pyright-browser@1.1.299`, `blockly@12.3.0`, `@blockly/field-colour@6.0.4`, `jszip@3.10.1`, `@xterm/xterm`.

## Implementations

### Shared rules

- Robot paths are absolute POSIX paths (`/main.py`, `/lib/foo.py`). Workspace paths are the same paths relative to the workspace root (`main.py`, `lib/foo.py`).
- **System paths**: Connection's `SYSTEM_PATHS` / `isSystemPath` (`/lib/XRPLib`, `/lib/ble`, `/lib/phew`, `/lib/AgXRPLib`, `/lib/xrpcode` and everything below them, `/boot.py`; owned by the official library update and XRP local). They are not synced, shown read-only, and excluded from backups unless asked. Other files under `/lib/` (drivers, `/lib/plugins/plugins.json`) are normal files. Local files and folders whose name starts with `.` are never uploaded.
- Text files are UTF-8. Files that are not valid UTF-8 open read-only with "Binary file (N bytes)" and can be exported, not edited.
- Max editable file size: 256 KB (larger files: export only).
- File types: `.py` → Python editor; `.blocks` → Blockly editor; `.json`, `.txt`, `.md`, `.csv` → Python editor component in plain-text / JSON mode (no LSP); others → binary view.
- User-visible strings come from the XRPWeb locale files through Site's `i18n` (XRPWeb's keys, e.g. `newFile`, `saveFileAs`, `no-editor-run`); strings XRPWeb does not have get new keys in the same files (`web/src/site/locales/{en,es}/xrpcode.json`, see Site).

### web/scripts/vendor-xrpweb.mjs and web/src/coding/xrpweb-url.ts

- Run by Site's `web/scripts/prepare.mjs` (package scripts `predev`, `prebuild`, `pretest`). Reads `web/xrpweb.json`, downloads `https://codeload.github.com/<repo>/tar.gz/<commit>` once into `web/.cache/xrpweb-<commit>.tar.gz` (reused when present; `--offline` fails if missing), and extracts only the files listed in "Relevant code" (plus Site's locale files, see Site). `web/.cache/`, `web/src/vendor/xrpweb/` and `web/public/xrpweb/` are gitignored.
- Import rewrites, applied to the vendored `.ts`/`.js` files only and failing the script if an expected pattern is missing (so an XRPWeb update that changes them is noticed):
  - `'@components/blockly/<x>'` → `'./<x>'`.
  - `'@/utils/i18n'` → `'@/site/i18n'`.
  - Nothing else is changed. Each vendored file gets a first line `// Vendored from Open-STEM/XRPWeb <commit> <original path> (GPL-3.0). Do not edit; see web/scripts/vendor-xrpweb.mjs.`
- Writes `web/src/vendor/xrpweb/SOURCE` (repo, commit, file list).
- `xrpwebAssetUrl(path: string): string`: XRPWeb's public asset URLs are origin-relative (`/plugins/x/blocks.js`, `drivers/qwiic_i2c/package.json`). An `http(s)://` URL is returned unchanged; otherwise the leading `/` is removed and the path is resolved against `SITE_ORIGIN + "/xrpweb/"` (`SITE_ORIGIN` = `window.location.origin`). `vercel.json` serves `/xrpweb/**` with `Access-Control-Allow-Origin: *` (header entry specified here, file owned by Site).

### web/src/coding/blocks-format.ts

The official format (XRPWeb `blockly.tsx` `blocklyToPython` / `loadBlocksIntoWorkspace`, same as v1): the generated Python, then a timestamp comment, then the workspace JSON on one comment line, so the robot can run a `.blocks` file directly as Python.

- `const BLOCKS_MARKER = "##XRPBLOCKS "`.
- `serializeBlocks(python: string, workspaceJson: string, now = new Date()): string`: `python + "\n\n\n## " + timestamp(now) + "\n" + BLOCKS_MARKER + workspaceJson`. `timestamp(d)` = local time `YYYY-MM-DD HH:mm:ss` (e.g. `2026-11-20 17:05:09`; XRPWeb's moment pattern `HH:MM:SS` prints the month and fractional seconds by mistake; the line is a comment, so the fix is harmless).
- `parseBlocks(text: string): { workspaceJson: string | null }`: the text after the last `BLOCKS_MARKER`; `null` if the marker is missing. Also accepts a bare JSON file starting with `{"blocks":{` (the oldest official format).

### web/src/coding/blockly/setup.ts

- `loadXrpBlockly(): Promise<{ Blockly; pythonGenerator; toolbox }>`: imports (once) `@/vendor/xrpweb/blockly/blockly-global` (sets `window.Blockly` / `window.BlocklyPython`, which plugins use), `xrp_blockly_configs` (which imports the XRPWeb blocks and generators), calls `registerFieldColour()` (`@blockly/field-colour`, as XRPWeb), `applyBlocklyLocale(i18n.language)`, and returns `getLocalizedToolboxJson()` after the plugin manager's changes (see plugins.ts).
- `blocklyToPython(ws): string`: `pythonGenerator.workspaceToCode(ws).replace("from numbers import Number\n", "Number = int\n")` (XRPWeb workaround: MicroPython has no `numbers` module), then `serializeBlocks(python, JSON.stringify(Blockly.serialization.workspaces.save(ws)))`.
- Themes: copy of XRPWeb's `dark` and `modern` themes (`blockly.tsx` top); `modern` in light mode, `dark` in dark mode (`useTheme().resolved`).
- On language change (`i18n.on("languageChanged")`): `applyBlocklyLocale(lang)` and `refreshBlocklyWorkspace(ws)` for each open Blockly editor (vendored helpers).

### web/src/coding/blockly/plugins.ts

Port of XRPWeb `PluginMgr` (logic unchanged, our glue).

- `class PluginManager`, one per robot session (`pluginManagerFor(session)`):
  - `check(session, info: RobotInfo): Promise<boolean>` (XRPWeb `pluginCheck`), run once after connect and after a driver install; returns whether the toolbox changed:
    1. `boardIdFor(info) === "xrp-2350"` (XRPWeb `configNonBeta`): append the block from `xrpwebAssetUrl("plugins/2350/nonbeta_blocks.json")` (`xrp_color_LED`) to the Control Board category, redefine `xrp_servo_deg` with servos 1–4 (XRPWeb `extendServoArrayForRP2350`, code copied), and load `plugins/2350/nonbeta_blocks.js`.
    2. `"xrp-nano"` (XRPWeb `configNanoXRP`): append `{kind: "BLOCK", type: "xrp_m_refl"}` to Sensors → Reflectance.
    - Each step is skipped when already applied (XRPWeb checks whether the block is already in the category).
    3. Read `/lib/plugins/plugins.json` (`{plugins: [{friendly_name, blocks_url, script_url}]}`) with `session.readFile`; missing file → no plugins. For each plugin not applied yet: ensure the "3rd Party" category (after Gamepad), add a sub-category `friendly_name` with the blocks from `blocks_url`, load `script_url`.
  - Toolbox changes are applied to the vendored `BlocklyConfigs.ToolboxJson` as XRPWeb does, then every open Blockly editor calls `workspace.updateToolbox(getLocalizedToolboxJson())`.
- `loadPluginScript(url)`: plugin scripts are ES modules importing `blockly/core` and `blockly/python` (XRPWeb's `index.html` maps them with an import map to `./assets/blockly-core.js` / `blockly-python.js`, but its build never emits files with those names, so plugin loading only works in XRPWeb's dev server). Instead, the script text is fetched and the two bare imports are rewritten: `import * as Blockly from 'blockly/core'` → `const Blockly = window.Blockly;`, `import { pythonGenerator } from 'blockly/python'` → `const pythonGenerator = window.BlocklyPython;` (regex on those two specifiers, any quote style; other code untouched); then `import(blobUrl)` of the result. Each URL is loaded once.
- Without a connected robot, Blockly files that use plugin blocks show those blocks as missing (XRPWeb has the same limitation; documented in its source).

### web/src/coding/BlocklyEditor.tsx

Port of XRPWeb `blockly.tsx`.

- `<BlocklyEditor path text onChange fontSize>`: `Blockly.inject(div, options)` in an effect (XRPWeb uses `react-blockly`, a thin wrapper around `inject` whose peer dependency stops at React 18; we call `inject` directly and dispose the workspace on unmount), with the toolbox from `loadXrpBlockly()`, XRPWeb's workspace options (grid, zoom controls, trashcan, `move: {scrollbars, drag, wheel}`); loads `parseBlocks(text).workspaceJson` with `Blockly.serialization.workspaces.load`; on each workspace change (debounced 300 ms; UI-only events ignored as in XRPWeb) calls `onChange(blocklyToPython(ws))`.
- Keeps the viewport (scroll, scale) per tab when switching tabs (XRPWeb `captureViewport` / `restoreViewport`); first open → `centerAndFit`.
- Font size: Blockly zoom follows the store's font size as XRPWeb does (`scale = fontSize / 14`).

### web/src/coding/monaco/setup.ts and lsp-client.ts

- `setup.ts` — `ensureMonacoInitialized(): Promise<void>`: XRPWeb's function unchanged (services: textmate, theme, configuration, keybindings, languages; the minimal Pyright extension registration; then `startLanguageClient()`), memoized, reset on failure.
- `lsp-client.ts` — `startLanguageClient()`: XRPWeb's `initializedAndStartLanguageClient`, unchanged except:
  - Stub bundle URL: `xrpwebAssetUrl("stdlib-source-with-typeshed-pyi.zip")` (XRPWeb uses a URL relative to the page, which is wrong under `/<slug>/code`).
  - XRPLib stubs: `firmwareLoaderUrl("boards/XRPLib/<dir>/xrplib.zip")` for the newest version in `boards/XRPLib/index.json` (XRPWeb `resolveLatestXrplibZipUrl`, kept); missing zip → skipped.
  - The Pyright worker starts once per page load and is shared by all Python tabs.
- Build integration: the site uses Vite with XRPWeb's Monaco-related Vite settings (Site, `vite.config.ts`: `worker.format: "es"`, `optimizeDeps` with `@codingame/esbuild-import-meta-url-plugin`, the `@monaco` chunk), so the `@codingame` packages, their workers and `.wasm` / CSS assets bundle as in XRPWeb. `PythonEditor` is imported only by the `/code` route (code-split). The e2e test below proves it; if it fails, open a `Bug` issue rather than switching editors silently.

### web/src/coding/PythonEditor.tsx

Port of XRPWeb `MonacoEditor.tsx` (editor part; Google Drive read-only logic removed).

- `<PythonEditor path text onChange language="python" | "json" | "plaintext" | "markdown" fontSize readOnly?>`: awaits `ensureMonacoInitialized()`, creates one Monaco model per tab with URI `file:///workspace<path>` (so Pyright resolves imports between the robot's files that are open), XRPWeb's editor options (`automaticLayout`, minimap off, `editor.fontSize`), theme `vs` / `vs-dark` from `useTheme().resolved`.
- Ctrl/Cmd+S → Save; F5 → Run (same handlers as the toolbar). XRPWeb's Ctrl+K organize-imports binding is kept.
- Disposes its model when the tab closes.

### web/src/coding/file-source.ts

- `interface FileSource { readonly kind: "robot" | "workspace"; list(path: string): Promise<DirEntry[]>; read(path: string): Promise<Uint8Array>; write(path: string, data: Uint8Array): Promise<void>; rename(src: string, dst: string): Promise<void>; remove(path: string): Promise<void>; mkdir(path: string): Promise<void>; }`.
- `class RobotFileSource implements FileSource`: forwards to `RobotSession` (`listDir`, `readFile`, `writeFile`, …). Directory removal removes children first (depth-first, one `remove` per entry). `write` creates missing parent folders.
- `class WorkspaceFileSource implements FileSource`: forwards to `WorkspaceClient` for one robot id.
- `fileSourceFor(mode, robot): FileSource | null`: app mode with a known `robotId` → `WorkspaceFileSource`; browser mode with a session → `RobotFileSource`; otherwise `null` (the panel shows "Connect to see the robot's files").

### web/src/coding/file-ops.ts

All operations work on a `FileSource`, so they behave the same on the robot and the workspace.

- `walk(source, root): Promise<string[]>`: every file under `root`, depth-first, one `list` per folder, skipping `SYSTEM_PATHS` unless `includeSystem`.
- `copyFile(source, src, dst)`: read + write (XRPWeb `copyfiledlg`); refuses an existing `dst` unless `overwrite`.
- `saveAs(source, tab, dst)`: writes the tab's text to `dst`, then the tab becomes `dst` (the old file is unchanged, XRPWeb behavior).
- `uploadFromComputer(source, folder, files: File[])`: each file (≤ 1 MB) written to `folder/<name>`; asks before overwriting (XRPWeb `uploadfiledlg`).
- `exportToComputer(source, paths)`: one file → download it under its name (XRPWeb "Export to PC"); a folder or several files → a zip (`jszip`) named `<folder or slug>.zip`.
- Name rules (all dialogs): no `/`, not empty, not starting with `.`; New File adds `.py` / `.blocks` if missing.

### web/src/coding/workspace-client.ts

- `class WorkspaceClient`, all calls under `/api/workspace/{robotId}` through Connection's `appRequest` (so errors arrive as `RobotError` / `RobotBusyError`):
  - `info(robotId) -> {path: string, robotConnected: boolean}`, `list/read/write/rename/remove/mkdir` (local files), `status(robotId, refresh = false) -> FileStatus[]`, `pull(robotId, paths?: string[]) -> SyncResult`, `upload(robotId, paths?: string[], force = false) -> SyncResult`, `openFolder(robotId)`.
  - `subscribe(robotId, cb: (e: WorkspaceEvent) => void): () => void`: `appSocket("/api/workspace/{robotId}/events")` (reconnects every 2 s), JSON-parsed.
  - `FileStatus`, `SyncResult`, `WorkspaceEvent` come from `core/src/workspace/types.ts`.

### web/src/coding/drafts.ts

- IndexedDB database `xrpcode`, store `drafts`, key `[robotKey, path]` (`robotKey` = robot id, or `summaryKey` while unidentified).
- `saveDraft(robotKey, path, text, baseText)` (debounced 500 ms by the caller), `loadDraft(robotKey, path) -> {text, baseText, savedAt} | null`, `deleteDraft(robotKey, path)`, `listDrafts(robotKey)`.
- Used in all modes for unsaved buffers. On opening a file with a draft whose `baseText` equals the current file content, the draft is restored silently; if the file changed meanwhile, the user chooses "Restore my unsaved changes" or "Discard".

### web/src/coding/store.ts

- `useCodingStore` (zustand), keyed by robot key, so tabs and console output survive switching subpages:
  - `tabs: Tab[]` where `Tab = {path; kind: "python" | "blocks" | "text" | "binary"; text: string; savedText: string; dirty: boolean}`, `activePath`.
  - `console: string[]` ring of the last 5000 lines (rendered into xterm when the Console mounts).
  - `fontSize: number` (global, not per robot): default 14 (XRPWeb `DEFAULT_FONTSIZE`), +/− 1 per click (XRPWeb), range 8–40, stored in `localStorage["xrpcode.fontSize"]`. Applies to Monaco, Blockly zoom and the console.
  - Actions: `openFile(path)`, `closeTab(path)`, `setText(path, text)`, `markSaved(path, text)`, `renameTab(old, new)`, `appendConsole(bytes)`, `setFontSize(n)`.
- Console bytes are appended by a subscription made once per robot session (`session.onConsole`), started when the session appears in the store, not by the Console component.

### web/src/coding/CodingPanel.tsx

- `<CodingPanel robot: CurrentRobot>`.
- Layout (desktop): the panel fills its area exactly (`h-full`, inside Site's full-height shell; no page scrolling, the console's bottom edge is the window's bottom edge). File tree on the left, editor tabs in the center, console at the bottom. Both are **resizable by dragging a splitter** (decision 2026-12-03, issue #56): a 6 px handle between tree and editor (`role="separator"`, `aria-orientation="vertical"`, cursor `col-resize`) and one between editor and console (`aria-orientation="horizontal"`, cursor `row-resize`), highlighted in the brand color on hover/drag. Dragging uses Pointer Events with `setPointerCapture`. Tree width: default 240 px, clamped to 160–600 px; console height: default 30% of the window height, clamped to 80 px – 80% of the body. Both sizes are stored in `localStorage["xrpcode.coding.treeWidth"]` / `["xrpcode.coding.consoleHeight"]` (px) and restored. Arrow keys on a focused splitter move it by 16 px. The console's xterm refits on resize (fit addon on a `ResizeObserver`).
- **Phones** (`matchMedia("(max-width: 767px)")`): the editor is not rendered; the page shows a centered message with a large **laptop icon** (lucide `Laptop`): "Code on your laptop", then "Coding is done on a laptop. On a phone, use the Control page to drive and run programs." and a button-styled link "Open Control" to the Control subpage (`subpageHref(slug, "control")`). Tablets and computers get the normal layout.
- Toolbar: **File** menu, **View** menu, **Save** (Ctrl/Cmd+S), **Run** (F5) / **Stop** (shown while running), and in app mode **Upload all**, **Pull**, **Open folder**, and the sync summary ("3 files to upload", "1 conflict").
  - **File** (XRPWeb order): New File… (`NewFileDialog`: name, type Python / Blockly, folder), Upload Files… (`UploadFilesDialog`), Export to PC (active tab's file), Save, Save As… (`SaveAsDialog`: folder tree + name), then **Drivers…** (`DriversDialog`), **Back up to ZIP…**, **Restore from ZIP…**.
  - **View**: View Python (Blockly tab: `ViewPythonDialog` shows the generated Python read-only, with Copy), Convert to Python (Blockly tab: writes `<name>.py` with the generated Python next to the `.blocks` file and opens it; the `.blocks` file is kept), Increase Font, Decrease Font.
  - Menu items that need an active tab show XRPWeb's `no-activetab` alert without one.
- URL query `?open=<robot path>` (used by Control Panel's "Edit layout"): read with `useSearchParams()`; opens that file as a tab on mount (creating an empty tab if the file does not exist yet), then removes the parameter (`setSearchParams` with `{ replace: true }`).
- While `robot.session` is `null` in app mode, files can still be edited and saved locally (Save then only writes locally; Run is disabled with "Connect the robot to run").
- After connect: `PluginManager.check` once.

### web/src/coding/FileTree.tsx

- `<FileTree source: FileSource; statuses?: Map<string, FileStatus>; onOpen(path)>`.
- Lists `/` on mount and each folder when first expanded (no recursive listing). **Refresh** re-lists the expanded folders; the tree also re-lists the affected folder after every operation, and after a run ends (programs may write files).
- Context menu: New File, New Folder, Rename, Copy… (`CopyFileDialog`), Delete (`ConfirmDialog`), Export to PC, Upload Files here (file picker or drag-and-drop onto a folder), and in app mode "Upload to robot" / "Get robot version" for one file.
- System paths are shown greyed and read-only, collapsed.
- App mode: each file shows its `FileStatus.state` as a badge (see `core/src/workspace/types.ts`).
- **Storage bar** (XRPWeb `calculateAvailableSpace`): a footer bar "used / total" from one `session.exec("import os;s=os.statvfs('/');print(s[0]*s[2],s[0]*s[3])")` (total, free), read on connect and after writes that came from this panel. Red above 90% used.

### web/src/coding/drivers.ts and dialogs/DriversDialog.tsx

Port of XRPWeb `driver-installs.tsx`; needs a connected robot (XRPWeb `driver-install-login` text otherwise).

- `loadCatalog(): Promise<Driver[]>`: `xrpwebAssetUrl("drivers/drivers.json")` → `{drivers: [{friendlyName, name, manufacturer, version, docUrl, url}]}`.
- `installedDrivers(session): Promise<Set<string>>`: names in `/lib` (`session.listDir("/lib")`, one call; XRPWeb lists `lib` the same way). A driver is installed when its `name` is present.
- `installDriver(session, packageUrl, installed, onProgress)` (XRPWeb `installDriver`): fetch the package JSON (`{urls: [[dest, src]], deps?: [[name, packageUrl]], blocks?: Plugin[], version}`), write each `src` (fetched with `xrpwebAssetUrl`) to `/lib/<dest>` (parents created); then each dependency not installed yet, recursively (folder created first when the name has no `.py`); then each `blocks` entry is appended to `/lib/plugins/plugins.json` (created if missing, no duplicates by `blocks_url`) and `PluginManager.check` runs.
- Dialog: the catalog as a checklist (name, manufacturer, version, doc link, "Installed" yes/no), **Install** for the checked ones with a progress line per file.
- App mode: files are written to the robot, then `pull(robotId, writtenPaths)` updates the workspace.

### web/src/coding/backup.ts and dialogs/BackupDialog.tsx, RestoreDialog.tsx

Replaces XRPWeb's Google Drive backup (user decision: no Drive).

- `backupToZip(source, slug, {includeSystem = false}, onProgress): Promise<Blob>`: `walk(source, "/")`, read each file, zip with paths relative to `/`, plus `xrpcode-backup.json` = `{slug, createdAt, files: n, includeSystem}`. Downloaded as `<slug>-backup-<YYYYMMDD-HHmmss>.zip`. In app mode the source is the workspace (no robot traffic); if the sync summary shows robot changes, the dialog first offers **Pull first**.
- `restoreFromZip(source, zip: File, onProgress)`: lists the entries (ignoring `xrpcode-backup.json` and system paths unless the backup has `includeSystem`), shows them with "N files will be overwritten" in `RestoreDialog`, then writes each one (parents created). App mode: written locally, then **Upload all**.
- Robot setup's firmware wizard offers "Back up files first" before flashing (XRPWeb `firmware-backup-promptdlg`), calling `backupToZip` with a `RobotFileSource`.

### web/src/coding/Splitter.tsx

- `<Splitter orientation: "vertical" | "horizontal" label onStart() onDrag(delta)>`: the 6 px handle described in Layout. `onStart` fires on pointer down (and before each arrow-key step); `onDrag(delta)` gets the pointer movement since pointer down along its axis (positive = right/down), or ±`SPLITTER_KEY_STEP` (16) for ArrowRight/ArrowDown (vertical: ArrowLeft/ArrowRight; horizontal: ArrowUp/ArrowDown). The caller keeps the size at `onStart` and sets `start ± delta`, clamped.
- `useStoredSize(key, initial: () => number): [px, set(px)]`: size state read from `localStorage[key]` (a positive number, else `initial()`), written (rounded) on each set; storage errors are ignored.

### web/src/coding/Console.tsx

- xterm.js with the fit addon. On mount writes the store's buffer; then appends live output. Keystrokes → `session.consoleWrite` (Ctrl-C → `session.stop()`, which uses the transport's stop rule, see Connection).
- Font size from the store. Buttons: **Clear**, **Copy all**. Disabled input while `session` is null.

### web/src/coding/run.ts

- `runFile(robot, tab, mode): Promise<void>` (XRPWeb run flow):
  1. No active runnable tab (`.py` / `.blocks`) → `no-editor-run` alert. No session → `XRP-not-connected` alert.
  2. `checkPower(session)`: `"switch_off"` / `"battery_low"` → `<PowerDialogs>`; **Cancel** stops here, **Run anyway** continues.
  3. Save **all** dirty tabs (XRPWeb `saveAllUnsavedEditors`), not only the active one.
  4. App mode: `upload(robotId)` of all locally changed files (so imported modules are current). If the result has conflicts, open `<ConflictDialog>` and stop; the user resolves and presses Run again.
  5. Writes a local marker line into the console (`\r\n[Run] /path\r\n`, dimmed; not sent to the robot), then `session.run("/" + path, bytes => store.appendConsole(bytes))`. While it runs, the toolbar and Site's top bar show Stop (→ `session.stop()`).
  6. When the run ends: the file tree refreshes the expanded folders.
  - If `session.running` is already true, Run is disabled.
  - `RobotBusyError` from another client → message "The robot is busy (another device is controlling it)".
- Run does not change the robot's run-on-boot file (issue #19).

### Save

- Browser mode: `RobotFileSource.write(path, text)`; on success `markSaved` and `deleteDraft`.
- App mode: `WorkspaceFileSource.write` (local), then if the robot is connected `upload(robotId, [path])`. A conflict opens `<ConflictDialog>`; the local save is kept either way.

### web/src/coding/ConflictDialog.tsx

- Shows local vs robot side by side with a Monaco diff editor (`monaco.editor.createDiffEditor`, read-only; robot content fetched with `session.readFile` only when the dialog opens). Actions: **Keep mine** (`upload(robotId, [path], force=true)`), **Use robot version** (`pull(robotId, [path])` and reload the tab), **Cancel**.

### core/src/workspace/types.ts

- `type SyncState = "synced" | "local_changed" | "robot_changed" | "conflict" | "local_only" | "robot_only" | "unknown"`.
- `syncState(local: string | null, robot: string | null | undefined, base: string | null): SyncState` (hashes; `null` = file missing on that side, `undefined` = no robot scan yet):
  - `unknown`: `robot === undefined`. `synced`: local == robot (both present). `local_changed`: robot == base ≠ local. `robot_changed`: local == base ≠ robot. `conflict`: all three differ (or base missing and local ≠ robot). `local_only` / `robot_only`: missing on one side (deletions are not synced in v1, see below).
- `interface FileStatus { path: string; state: SyncState; localSize: number | null; robotSize: number | null }`.
- `interface SyncResult { done: string[]; conflicts: string[]; errors: Record<string, string> }`.
- `type WorkspaceEvent = {type: "changed"; paths: string[]} | {type: "status"; files: FileStatus[]}`.

### app/src/workspace/snippets.ts

MicroPython strings for the robot (output rules of Connection's snippets: one compact line per item, < 160 characters, for Bluetooth; strings embedded with `JSON.stringify`).

- `snippetWalk(root = "/", skip = SYSTEM_PATHS)`: prints `path\tsize` for every file under `root`, recursively with `os.ilistdir`, skipping the system paths.
- `snippetHash(paths: string[])`: for each path prints `path\t<sha256 hex>` (reads in 512-byte chunks with `hashlib.sha256`; prints `path\t-` if missing). Called only for files whose size equals the base size (a size difference already proves a change), so the robot hashes as little as possible.
- `parseLines(stdout) -> [string, string][]`: splits the tab-separated lines.

### app/src/workspace/syncdb.ts

- `.xrpcode/sync.json` inside the workspace: `{"version": 1, "robotId": "<id>", "files": {"<path>": {"base": "<sha256>", "size": n, "robotHash": "<sha256>|null|\"size:<n>\"", "robotSize": n|null}}, "robotScannedAt": <unix ms>|null}`.
- `robotHash` is `"size:<n>"` (matches no real hash) when the scan did not hash the file because its size alone proves it differs from the base and from the local copy.
- `class SyncDb(path, robotId)`: `load()` (App shell's `readJsonFile`, fallback empty), `save()` (`writeJsonFile`), `setBase(path, sha, size)`, `setRobot(path, sha | null, size | null)`, `forget(path)`, `get(path)`, `paths()`.

### app/src/workspace/workspace.ts

- `class Workspace`
  - `constructor(root: string, robotId: string, getSession: () => RobotSession | null)`; `init()` creates the folder and `.xrpcode/sync.json` (so the folder is found by `robotId`); `close()` stops watchers; `robotConnected` getter.
  - Local file ops on `root` (`node:fs/promises`): `list(path) -> DirEntry[]`, `read(path) -> Uint8Array`, `write(path, data)` (App shell's `writeFileAtomic`), `rename`, `remove`, `mkdir`. Paths are validated with `resolveInside(root, path)`: no `..` segments, no absolute or drive paths, not under `.xrpcode/`; otherwise `HttpError(400, "invalid_path")`.
  - `scanRobot(): Promise<void>`: one `snippetWalk` via `session.exec`, then `snippetHash` (20 paths per call) for the files whose robot size equals the base size or the local copy's size (those may already be identical), then stores the results in `SyncDb`. Throws `RobotBusyError` while a program runs (from the session). No session → `HttpError(409, "robot_not_connected")`.
  - `status(refresh = false): Promise<FileStatus[]>`: local SHA-256 hashes (`node:crypto`, cached by `(mtimeMs, size)`), robot data from the last scan, state from `syncState`; `refresh` calls `scanRobot()` first.
  - `pull(paths?: string[]): Promise<SyncResult>`: no `paths` = every file whose state is `robot_changed` or `robot_only` (never overwrites `local_changed` or `conflict` files; those are listed in `conflicts`). With explicit `paths` (the user's choice, e.g. the conflict dialog's "Use robot version") the files are overwritten whatever their state. Reads with `session.readFile`, writes locally, sets base.
  - `upload(paths?: string[], force = false): Promise<SyncResult>`: no `paths` = every `local_changed` / `local_only` file plus `conflict` files (which land in `conflicts` unless `force`). Before writing a file, re-hashes that one robot file (one `snippetHash`) unless the scan is < 5 s old; if it differs from base and `force` is false → `conflicts`. Writes with `session.writeFile` (atomic on the robot), creates parent folders with `mkdir`, sets base and robot hash.
  - Deletions are not propagated in v1: deleting locally or on the robot makes the file `robot_only` / `local_only`; the UI offers "Delete on robot too" / "Delete locally too" explicitly from the file menu.
  - `watch(onEvent: (e: WorkspaceEvent) => void): () => void`: `fs.watch(root, {recursive: true})` (native on Windows and macOS), changes batched for 200 ms into one `changed` event (paths relative to `root`, ignoring `.xrpcode/` and `*.tmp`), so files written by an agent appear in the browser at once.
- First creation: when a workspace folder is created for a robot that has files, the app does an initial `pull()` the first time the robot is connected (all files are `robot_only`, so nothing local is overwritten).

### app/src/workspace/manager.ts

- `class WorkspaceManager`
  - `constructor(connections: ConnectionManager, root: string)`.
  - `workspace(robotId: string): Promise<Workspace>`: folder `root/<formatSlug(name, shortId)>`, found through `.xrpcode/sync.json`'s `robotId` (so a renamed robot keeps its folder; the folder is renamed to the new slug when no other folder has that name). Unknown robot → `HttpError(404, "unknown_robot")`.
  - `connections.onSession(...)`: on the first connect of a robot with no workspace, creates the folder and schedules the initial pull.
  - `path(robotId): Promise<string>`; `idle(): Promise<void>` resolves when the initial pulls started so far finished (tests).
  - `close()`: stops every watcher (called by App shell's `stop()`).

### app/src/workspace/api.ts

- `workspaceRoutes(manager: WorkspaceManager, opts?: {openPath?: (path) => Promise<unknown>}): FastifyPluginAsync`, registered at `/api/workspace`. Errors go through App shell's error handler (`409` busy, `404` unknown robot, `400` invalid path).
  - `GET /:robotId` → `{path, robotConnected}`.
  - `GET /:robotId/files?path=` → `DirEntry[]`; `GET /:robotId/file?path=` → `application/octet-stream`; `PUT /:robotId/file?path=` (raw body) → `204`; `DELETE /:robotId/file?path=` → `204`; `POST /:robotId/rename` `{src, dst}`; `POST /:robotId/mkdir` `{path}`.
  - `GET /:robotId/status?refresh=0|1` → `FileStatus[]`.
  - `POST /:robotId/pull` `{paths?}` → `SyncResult`; `POST /:robotId/upload` `{paths?, force?}` → `SyncResult`.
  - `POST /:robotId/open-folder` → Electron `shell.openPath` (injected, so tests need no Electron).
  - `GET /:robotId/events` (WebSocket) → `WorkspaceEvent` JSON; the watcher runs only while at least one socket is open.

## Tests

### tests/web/coding/blocks-format.test.ts

- `parseBlocks(serializeBlocks(py, json))` returns `json`; a file containing the marker twice uses the last; a bare `{"blocks":{...}}` file parses; plain Python returns `null`.
- `timestamp(new Date(2026, 10, 20, 17, 5, 9))` is `2026-11-20 17:05:09`.
- A `.blocks` file saved by the official IDE (fixture copied from `XRPCode/lib/XRPExamples/gamepad_example.blocks`) parses.

### tests/web/coding/vendor-xrpweb.test.ts

- Runs `vendor-xrpweb.mjs` against a fixture tarball (a minimal XRPWeb tree) with `--offline` and a pre-filled cache: the listed files are written, the alias imports are rewritten, each file starts with the vendored header, `SOURCE` lists them; a fixture missing an expected import pattern makes the script fail.
- `xrpwebAssetUrl`: `/plugins/a/b.js`, `plugins/a/b.js` → `<origin>/xrpweb/plugins/a/b.js`; `https://x/y` unchanged.

### tests/web/coding/blockly-setup.test.ts (jsdom, real vendored files)

- `loadXrpBlockly()` registers every block type used in the gamepad example fixture; `blocklyToPython` on that workspace returns text that `parseBlocks` reads back, contains `XRPLib` imports, and never contains `from numbers import Number`.
- The toolbox category names follow `i18n.language` (`en` vs `es`).

### tests/web/coding/plugins.test.ts (FakeRobot from Connection, mocked `fetch`)

- `xrp-2350` adds `xrp_color_LED` to Control Board once (a second `check` returns `false`); `xrp-nano` adds `xrp_m_refl`; a `/lib/plugins/plugins.json` with one plugin adds the "3rd Party" category after Gamepad with that sub-category; no `plugins.json` → no change.
- `loadPluginScript` rewrites both bare imports (single and double quotes) and leaves other lines unchanged; the same URL is loaded once.

### tests/web/coding/drivers.test.ts (FakeRobot, mocked `fetch` of `public/xrpweb/drivers` fixtures)

- Installing a driver with one dependency writes the dependency's files and the driver's files under `/lib/`, skips an already installed dependency, and appends its `blocks` to `/lib/plugins/plugins.json` without duplicates; `installedDrivers` reads `/lib` with one `listDir`.

### tests/web/coding/file-ops.test.ts (FakeRobot)

- `RobotFileSource`: write/read/rename/remove round trip; removing a folder removes its children first; writing `/a/b/c.py` creates `/a` and `/a/b`.
- `walk` skips system paths unless `includeSystem`; `copyFile` refuses an existing target; `saveAs` leaves the original file unchanged and renames the tab; `exportToComputer` of a folder yields a zip with relative paths; name rules reject `a/b`, `""`, `.x` and add the extension.

### tests/web/coding/backup.test.ts (FakeRobot)

- `backupToZip` then `restoreFromZip` into an empty FakeRobot reproduces every non-system file byte for byte; `xrpcode-backup.json` is present and not restored; system paths are excluded unless `includeSystem`.

### tests/web/coding/store.test.ts

- Tabs and console buffer persist across unmounting `CodingPanel`; the console ring keeps the last 5000 lines; font size is clamped to 8–40 and persisted.

### tests/web/coding/drafts.test.ts (fake-indexeddb)

- Save/load/delete; a draft whose base differs from the current file is reported as stale.

### tests/web/coding/coding-panel.test.tsx (React Testing Library; `PythonEditor` and `BlocklyEditor` mocked with textareas)

- Browser mode: Save writes to the robot and clears the draft; Run saves **all** dirty tabs, calls `checkPower`, then `session.run` with the absolute path; `checkPower → "switch_off"` shows the power dialog and Cancel does not run; Stop calls `session.stop`; Run without an active runnable tab shows `no-editor-run`.
- App mode: Save writes locally and calls `upload` with the path; a conflict result opens the dialog; Run uploads all changed files before `run`.
- No session in app mode: Save works, Run is disabled.
- At 375 px width (mocked `matchMedia`) the editor is not rendered and the laptop message links to `/<slug>/control`.
- Splitters: dragging the tree splitter by +100 px widens the tree by 100 px and stores the width; a stored width outside 160–600 is clamped; ArrowDown on the console splitter makes the console 16 px smaller (console splitter is above it).
- File menu: New File creates `name.py` / `name.blocks` and opens it; Convert to Python writes the `.py` next to the `.blocks` file; Increase Font raises the store's font size by 1.

### tests/e2e/coding-editor.spec.ts (Playwright against `pnpm build && pnpm preview`, no robot)

- Opening `/test-00000/code` in app-less browser mode with a mocked connection: creating a Python tab and typing `from XRPLib.differential_drive import DifferentialDrive` then `DifferentialDrive.` shows a Pyright completion list containing `get_default_differential_drive`; typing `x: int = "a"` shows a diagnostic. A Blockly tab renders the toolbox with the Drive Train category. (Proves the Monaco/Pyright and Blockly integration in our Vite build.)

### tests/core/workspace/state.test.ts

- Table test of `syncState` for every combination of local/robot/base presence and equality, including `undefined` robot → `unknown`.

### tests/app/workspace/workspace.test.ts (FakeRobot from Connection, temp folder)

- Initial pull copies all non-system robot files and none of the system paths (`/lib/XRPLib`, `/lib/ble`, `/lib/phew`, `/lib/xrpcode`, `/boot.py`).
- `scanRobot` hashes only files whose size equals the base size (asserted from the paths in `fake.commands` for the hash snippet).
- Local edit → `local_changed` → `upload()` writes it and the state becomes `synced`. Robot edit → `robot_changed` → `pull()`. Both edited → `conflict`; `upload()` refuses; `upload(undefined, true)` overwrites.
- Path validation rejects `../x`, `/etc/passwd`, `C:\\x`, `.xrpcode/sync.json`.
- `scanRobot` while a program runs throws `RobotBusyError`.
- Snippet output lines stay < 160 characters for paths up to 90 characters.
- A file written directly to disk produces one `changed` event within 2 s; writes under `.xrpcode/` produce none.

### tests/app/workspace/manager.test.ts

- The folder name is the slug; after a rename the same workspace is found by `robotId` and the folder is renamed.

### tests/app/workspace/api.test.ts (`fastify.inject`)

- Every route returns the documented shape; a busy robot gives `409`, an unknown robot `404`, `../x` `400`; a WebSocket client receives a `changed` event after a file is written to disk.
