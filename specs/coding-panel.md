# Coding Panel

The `/(slug)/code` subpage: file manager, Python editor (Monaco + Pyright, reused from XRPWeb), Blockly editor (XRPWeb's blocks, toolbox, plugins), drivers installer, ZIP backup/restore, console, and Run/Stop. In the local app, each robot is linked to a **local project folder** (typically a Git repository) that the user edits in any IDE or coding agent and syncs with the robot.

Decisions (2026-11-20, issues #12 and #20):

- The **robot filesystem is the source of truth** (as in the official IDE).
- **App mode** (decision 2026-12-03, issue #31, replacing the per-robot mirror `~/XRPCode/<slug>/`): each robot is **linked to a project folder** chosen by the user, typically a Git repository managed with normal Git tools on the laptop. One folder can be linked to several robots (1 repo ↔ N robots); each robot keeps its own sync state. The editor edits the folder; saving uploads that file when the robot is connected; **Upload all** / **Pull** and the **Sync dialog** sync explicitly, with hash checks that detect conflicts. IDEs and coding agents edit the same folder (with the repo's own `AGENTS.md` / `CLAUDE.md`).
  - A robot with no link gets a **default project folder** `workspacesDir()/<slug>/` on first use (created empty, so the initial pull overwrites nothing). Linking another folder **never syncs by itself**: the Sync dialog opens and the user chooses Upload all, Pull all, or per file.
  - Only the **sync root** (the whole folder by default, or a subfolder such as `robot/`) maps to the robot's `/`; repo files such as `README.md`, `AGENTS.md`, tests or `.git/` are never uploaded (ignore rules below).
  - Sync state lives in the app's data folder, not in the repo, so the repo stays clean.
  - No Git on the robot (minimal robot rule) and no robot ↔ GitHub link: Git stays on the laptop. Deleting on the robot only happens through an explicit "Delete on robot". A 3-way text merge is not in v1 (conflicts: keep mine / use robot, with a diff).
- **Browser mode** (no app): the editor edits robot files directly; unsaved edits are kept as drafts in IndexedDB.
- **Repo mode** (issue #157): any robot (browser or app mode) can be linked to a **GitHub repository**, so many robots run the same code. The link (URL, branch, subfolder, last synced commit, the files Sync wrote) is stored on the robot in `/lib/xrpcode/repo.json`. On connect the panel checks whether the robot has the branch's latest commit; **Sync** copies the repo's files onto the robot. It only copies files: no Git runs in the browser or on the robot. **Without the app: public repositories only, GitHub → robot only**, through GitHub's public REST API (no sign-in, no token, no server). **Push and private repositories need the app**: the robot's linked project folder is a Git clone, and the app runs the user's own `git` (their existing credentials) to pull, commit and push. XRPCode never stores a GitHub token.
- **No coding on phones** (decision 2026-11-20, issue #23): the panel targets computers and tablets. Phones drive the program already running (the start file, #156).
- **Robot-page mode** (decision 2026-12-12, issue #87): on laptops and tablets the robot-served page (Site, "Robot-page bundle") includes the panel as its `#/code` tab, loaded lazily, in **browser mode** over the Wi-Fi session. The page's origin is the robot (`http://<robot>`), so every site asset and worker is loaded from the site origin given with `setAssetOrigin` (below): assets with CORS, workers through `crossOriginWorker`. Nothing else differs from browser mode.
- **Reuse XRPWeb** (`Open-STEM/XRPWeb`, GPL-3.0): the Monaco editor with the in-browser Pyright language server and its stub bundles, the Blockly 12 blocks / Python generators / toolbox / locales, the block plugin system, the drivers catalog. Files that work unchanged are vendored unchanged (only import paths are rewritten); files tied to XRPWeb's managers (`AppMgr`, `EditorMgr`, `CommandToXRPMgr`) are ported: their logic is kept, the glue is ours.
- **No Google Drive** (user decision): XRPWeb's Drive storage and Drive backup are replaced by ZIP backup/restore to the computer.
- **File explorer, not menus** (issue #159): there is no File or View menu. Everything about files is in the file tree's right-click menu, VS Code style (new, upload, rename, cut/copy/paste, duplicate, drag to move, download, delete, Convert to Python for `.blocks`); font size is Ctrl/Cmd `=` / `-`; View Python, Save As and the Copy dialog are gone; `.md` files open with a live preview beside the source.
- **Official parity** (XRPWeb file features, reached from the tree): New File (Python or Blockly), Upload Files, Download (XRPWeb "Export to PC"), Save, New Folder, Rename, Delete, storage bar, Convert to Python, font size, drivers, 3rd-party block plugins, power check before Run, save all before Run. **Run runs the open file only**; what runs at boot is the robot's **start file** (`/start.py`, else `/start.blocks`), started by XRP local's fixed `/main.py` launcher (issue #156, replacing #19's "Run rewrites `/main.py`"). AI Buddy is replaced by the Agent module.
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
- `web/src/coding/file-ops.ts` (copy, move, duplicate, paste, convert to Python, upload-from-PC, download, walk)
- `web/src/coding/workspace-client.ts` (client for the app's `/api/workspace`)
- `web/src/coding/drafts.ts` (IndexedDB drafts)
- `web/src/coding/blocks-format.ts` (read/write the official `.blocks` file format)
- `web/src/coding/FileTree.tsx` (file manager + storage bar)
- `web/src/coding/EditorTabs.tsx` (tab strip)
- `web/src/coding/dialogs/FileDialogs.tsx`: `NewFileDialog`, `NewFolderDialog`, `UploadFilesDialog`, `ConfirmDialog` (ported from XRPWeb `components/dialogs/newfiledlg.tsx`, `create-node-dlg.tsx`, `uploadfiledlg.tsx`, `confirmdlg.tsx`). `SaveAsDialog`, `CopyFileDialog` and `ViewPythonDialog` are removed (#159).
- `web/src/coding/FileMenu.tsx` (the tree's right-click menu, #159)
- `web/src/coding/MarkdownPreview.tsx` (rendered `.md` preview, #159)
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
- `web/src/coding/dialogs/LinkFolderDialog.tsx` (choose or create the robot's project folder)
- `web/src/coding/dialogs/SyncDialog.tsx` (per-file sync view with diffs)
- `web/src/coding/run.ts` (`runFile`: power check, save all, upload, run the open file)
- `web/src/coding/StartNotice.tsx` (one-time notice after `ensureStartLauncher` converted the robot, issue #156)
- `web/src/coding/xrpweb-url.ts` (`xrpwebAssetUrl`, `setAssetOrigin`, `assetOrigin`)
- `web/src/coding/repo/github.ts` (public GitHub REST API: parse a repo URL, branch head, file tree, raw file download; #157)
- `web/src/coding/repo/sha1.ts` (pure SHA-1 and Git blob hashes; works where `crypto.subtle` is missing, e.g. the robot page over plain HTTP; #157)
- `web/src/coding/repo/repo-sync.ts` (`/lib/xrpcode/repo.json`, connect-time check, Sync plan and apply; #157)
- `web/src/coding/repo/RepoBar.tsx`, `web/src/coding/repo/RepoDialogs.tsx` (toolbar chip, Link repo dialog, Sync dialog, app-mode Commit & push dialog; #157)
- `web/src/coding/monaco/cross-origin-worker.ts` (`crossOriginWorker`, issue #87)
- `web/scripts/vendor-xrpweb.mjs`

Shared (`core/src/workspace/`, part of `@xrpcode/core`):

- `core/src/workspace/types.ts` (`SyncState`, `FileStatus`, `SyncResult`, `WorkspaceEvent`, `syncState()`: the types and the state rule used by both the app and the website)
- `core/src/workspace/ignore-match.ts` (`createIgnoreMatcher`: the built-in ignore rules and the `.xrpignore` pattern matcher, shared by the app's `IgnoreRules` and repo Sync; #157)
- `core/src/workspace/git-types.ts` (`GitStatus`; #157)

Local app (`app/src/workspace/`, TypeScript):

- `app/src/workspace/snippets.ts` (robot walk and hash snippets)
- `app/src/workspace/syncdb.ts` (`SyncDb`: one robot's sync state in the data folder)
- `app/src/workspace/links.ts` (`LinkStore`: robot → project folder registry)
- `app/src/workspace/ignore.ts` (`IgnoreRules`: built-in ignores and `.xrpignore`, matching delegated to core's `createIgnoreMatcher`)
- `app/src/workspace/git.ts` (runs the user's `git` in a linked folder: status, pull, commit & push, clone; #157)
- `app/src/workspace/workspace.ts` (`Workspace`: one robot's view of its linked folder)
- `app/src/workspace/manager.ts` (`WorkspaceManager`)
- `app/src/workspace/api.ts` (`workspaceRoutes`)
- `app/src/workspace/index.ts` (re-exports `WorkspaceManager` and `Workspace` for the App shell's lazy import)

Tests: `tests/core/workspace/*.test.ts`, `tests/web/coding/*.test.ts(x)`, `tests/e2e/coding-editor.spec.ts`, `tests/app/workspace/*.test.ts`.

## Imports

- `RobotSession`, `RobotSummary`, `RobotInfo`, `DirEntry`, `RobotError`, `RobotBusyError`, `formatSlug`, `SYSTEM_PATHS`, `isSystemPath` from Connection (`@xrpcode/core`).
- `useConnection()` (`mode`), `appRequest`, `appSocket` from Connection (website).
- `ensureStartLauncher(session)`, `START_PATHS` from XRP local (`web/src/xrp-local/`, issue #156).
- `boardIdFor(info)`, `checkPower(session)`, `<PowerDialogs>`, `firmwareLoaderUrl(path)` from Robot setup (`web/src/robot-setup/`).
- `ConnectionManager.session(robotId)`, `ConnectionManager.addListener`, `ConnectionManager.onSession` and `ConnectionManager.summaries()` from Connection (app side, `app/src/connection/manager.ts`).
- `CurrentRobot` from Site (`robot` prop), `useTheme()`, `i18n` (the i18next instance) and `useTranslation()` from Site (`web/src/site/i18n.ts`).
- `workspacesDir()`, `dataDir()` (`app/src/paths.ts`), `readJsonFile`, `writeJsonFile`, `writeFileAtomic` (`app/src/json-file.ts`) and `HttpError` (`app/src/errors.ts`) from App shell.
- External: `react-markdown`, `remark-gfm` (already used by Agent). Versions pinned to XRPWeb's lockfile: `monaco-editor` = `npm:@codingame/monaco-vscode-editor-api@11.1.2` and the `@codingame/monaco-vscode-*` 11.1.2 packages XRPWeb uses, `monaco-languageclient@9.1.0`, `@typefox/pyright-browser@1.1.299`, `blockly@12.3.0`, `@blockly/field-colour@6.0.4`, `jszip@3.10.1`, `@xterm/xterm`.

## Implementations

### Shared rules

- Robot paths are absolute POSIX paths (`/main.py`, `/lib/foo.py`). Workspace paths are the same paths relative to the **sync directory** (`join(folder, syncRoot)`) of the linked folder (`main.py`, `lib/foo.py`).
- **System paths**: Connection's `SYSTEM_PATHS` / `isSystemPath` (`/lib/XRPLib`, `/lib/ble`, `/lib/phew`, `/lib/AgXRPLib`, `/lib/xrpcode` and everything below them, `/boot.py`; owned by the official library update and XRP local). They are not synced, shown read-only, and excluded from backups unless asked. Other files under `/lib/` (drivers, `/lib/plugins/plugins.json`) are normal files. Local files and folders whose name starts with `.` are never uploaded.
- Text files are UTF-8. Files that are not valid UTF-8 open read-only with "Binary file (N bytes)" and can be exported, not edited.
- Max editable file size: 256 KB (larger files: export only).
- File types: `.py` → Python editor; `.blocks` → Blockly editor; `.json`, `.txt`, `.md`, `.csv` → Python editor component in plain-text / JSON mode (no LSP); others → binary view.
- User-visible strings come from the XRPWeb English locale file through Site's `i18n` (XRPWeb's keys, e.g. `newFile`, `saveFileAs`, `no-editor-run`); strings XRPWeb does not have get new keys in `web/src/site/locales/en/xrpcode.json` (see Site).

### web/scripts/vendor-xrpweb.mjs and web/src/coding/xrpweb-url.ts

- Run by Site's `web/scripts/prepare.mjs` (package scripts `predev`, `prebuild`, `pretest`). Reads `web/xrpweb.json`, downloads `https://codeload.github.com/<repo>/tar.gz/<commit>` once into `web/.cache/xrpweb-<commit>.tar.gz` (reused when present; `--offline` fails if missing), and extracts only the files listed in "Relevant code" (plus Site's locale files, see Site), and copies Blockly's `media/` directory (`node_modules/blockly/media`) into `web/public/xrpweb/blockly-media/` (issue #125). `web/.cache/`, `web/src/vendor/xrpweb/` and `web/public/xrpweb/` are gitignored.
- Import rewrites, applied to the vendored `.ts`/`.js` files only and failing the script if an expected pattern is missing (so an XRPWeb update that changes them is noticed):
  - `'@components/blockly/<x>'` → `'./<x>'`.
  - `'@/utils/i18n'` → `'@/site/i18n'`.
  - Nothing else is changed. Each vendored file gets a first line `// Vendored from Open-STEM/XRPWeb <commit> <original path> (GPL-3.0). Do not edit; see web/scripts/vendor-xrpweb.mjs.`
- Writes `web/src/vendor/xrpweb/SOURCE` (repo, commit, file list).
- `xrpwebAssetUrl(path: string): string`: XRPWeb's public asset URLs are origin-relative (`/plugins/x/blocks.js`, `drivers/qwiic_i2c/package.json`). An `http(s)://` URL is returned unchanged; otherwise the leading `/` is removed and the path is resolved against `assetOrigin() + "/xrpweb/"`.
- `setAssetOrigin(origin: string)` / `assetOrigin(): string` (issue #87): re-exported from Site's `web/src/site/asset-url.ts` (`siteAssetUrl`, `setAssetOrigin`, `assetOrigin`), the origin site assets are loaded from; default `window.location.origin`; the robot-page bundle sets it to its own script's origin.
- `crossOriginWorker(url: URL | string, opts?: WorkerOptions): Worker` (`monaco/cross-origin-worker.ts`, issue #87): when `url`'s origin equals `location.origin`, `new Worker(url, opts)`. Otherwise (robot page: the worker script is on the site, the page on the robot; browsers refuse cross-origin worker scripts) creates a same-origin `blob:` worker whose only content loads the real script: for `type: "module"`, `import "<absolute url>";`; for classic workers, `importScripts("<absolute url>");`, and returns that worker (the module import needs the CORS header the site sends on `/robot-page/**` and `/xrpweb/**`). The blob URL is **not** revoked (#110): Pyright's worker starts its background analysis worker with `new Worker(self.location.toString())`, and under the shim `self.location` is this blob URL, so a revoked URL would stop all type checking (completions still work: they run in the foreground). The leak is one tiny blob per worker. The Pyright worker in `lsp-client.ts` is created as a **classic** worker (`crossOriginWorker(pythonWorkerUrl)`, no `type: "module"`), because Pyright re-launches `self.location` as a classic worker, which must therefore hold `importScripts(...)`, not an `import` statement. Every worker the Coding Panel creates (Monaco editor workers in `monaco/setup.ts`'s `MonacoEnvironment.getWorker`, the Pyright worker in `lsp-client.ts`) goes through it.
  - A worker that still fails to start (the `error` event before it answers) must not break editing: Monaco without its worker keeps working on the main thread, and a failed Pyright worker only disables Python diagnostics/completion (the editor shows a small "Python checks unavailable" note in the status area). `vercel.json` serves `/xrpweb/**` with `Access-Control-Allow-Origin: *` (header entry specified here, file owned by Site).

### web/src/coding/blocks-format.ts

The official format (XRPWeb `blockly.tsx` `blocklyToPython` / `loadBlocksIntoWorkspace`, same as v1): the generated Python, then a timestamp comment, then the workspace JSON on one comment line, so the robot can run a `.blocks` file directly as Python.

- `const BLOCKS_MARKER = "##XRPBLOCKS "`.
- `serializeBlocks(python: string, workspaceJson: string, now = new Date()): string`: `python + "\n\n\n## " + timestamp(now) + "\n" + BLOCKS_MARKER + workspaceJson`. `timestamp(d)` = local time `YYYY-MM-DD HH:mm:ss` (e.g. `2026-11-20 17:05:09`; XRPWeb's moment pattern `HH:MM:SS` prints the month and fractional seconds by mistake; the line is a comment, so the fix is harmless).
- `parseBlocks(text: string): { workspaceJson: string | null }`: the text after the last `BLOCKS_MARKER`; `null` if the marker is missing. Also accepts a bare JSON file starting with `{"blocks":{` (the oldest official format).
- `blocksPython(text: string): string` (#159): the Python part of a `.blocks` file: everything before the last `"\n\n\n## "` that precedes `BLOCKS_MARKER` (the timestamp line), with trailing whitespace trimmed and one final `\n`; a file without the marker returns the whole text; the bare-JSON format returns `""`.

### web/src/coding/blockly/setup.ts

- `loadXrpBlockly(): Promise<{ Blockly; pythonGenerator; toolbox }>`: imports (once) `@/vendor/xrpweb/blockly/blockly-global` (sets `window.Blockly` / `window.BlocklyPython`, which plugins use), `blockly/blocks` (issue #125: registers standard blocks and shadow blocks like `math_number`), `xrp_blockly_configs` (which imports the XRPWeb blocks and generators), calls `registerFieldColour()` (`@blockly/field-colour`, as XRPWeb), `applyBlocklyLocale(i18n.language)`, and returns `getLocalizedToolboxJson()` after the plugin manager's changes (see plugins.ts).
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

- `<BlocklyEditor path text onChange fontSize>`: `Blockly.inject(div, options)` in an effect (XRPWeb uses `react-blockly`, a thin wrapper around `inject` whose peer dependency stops at React 18; we call `inject` directly and dispose the workspace on unmount), with the toolbox from `loadXrpBlockly()`, `media: xrpwebAssetUrl("blockly-media/")` (issue #125: local/CORS sprites instead of `blockly-demo.appspot.com`), subtle dot grid (`spacing: 20, length: 1, snap: true`, theme-appropriate subtle colour) and XRPWeb's workspace options (zoom controls, trashcan, `move: {scrollbars, drag, wheel}`); loads `parseBlocks(text).workspaceJson` with `Blockly.serialization.workspaces.load`; on each workspace change (debounced 300 ms; UI-only events ignored as in XRPWeb) calls `onChange(blocklyToPython(ws))`.
- Keeps the viewport (scroll, scale) per tab when switching tabs (XRPWeb `captureViewport` / `restoreViewport`); first open → fit and center, never zoomed in past the font-size scale (#125 reopen): `Blockly.svgResize(ws)`, then `ws.zoomToFit()` only when the workspace has blocks, then `if (ws.scale > startScale) ws.setScale(startScale)` (`startScale = fontSize / BASE_FONT_SIZE`), then `ws.scrollCenter()`. An empty or nearly empty file therefore opens at `startScale`, not at `maxScale`. `zoom.maxScale` is `3`.
- Trashcan and zoom controls (#125 reopen: they looked too large): rendered at 70 % of Blockly's native size through CSS scoped to the editor host (class `xrp-blockly`): `.xrp-blockly .blocklyTrash, .xrp-blockly g:has(> .blocklyZoom) { scale: 0.7; transform-box: view-box; transform-origin: 100% 100%; }` (the CSS `scale` property composes with Blockly's own `transform` attribute; `view-box` anchors at the workspace's bottom-right corner, because each element's `fill-box` includes the whole unclipped 96×124 sprite; the three zoom buttons are scaled through their shared parent group, which Blockly translates). No global CSS rule may resize Blockly's SVG `image` elements (Tailwind's preflight targets `img`/`svg` elements, not SVG `image`; if a rule does, reset it under `.xrp-blockly`). Verified 2026-12-16 in a real browser (robot-page laptop flow): workspace scale 1, visible trash width 32.9 px (47 × 0.7, measured on the lid `clipPath rect`), sprites load.
- Font size: Blockly zoom follows the store's font size as XRPWeb does (`scale = fontSize / 14`).

### web/src/coding/monaco/setup.ts and lsp-client.ts

- `setup.ts` — `ensureMonacoInitialized(): Promise<void>`: XRPWeb's function unchanged (services: textmate, theme, configuration, keybindings, languages; the minimal Pyright extension registration; then `startLanguageClient()`), memoized, reset on failure.
- `lsp-client.ts` — `startLanguageClient()`: XRPWeb's `initializedAndStartLanguageClient`, unchanged except:
  - Stub bundle URL: `xrpwebAssetUrl("stdlib-source-with-typeshed-pyi.zip")` (XRPWeb uses a URL relative to the page, which is wrong under `/robot/<slug>/code`).
  - XRPLib stubs: `firmwareLoaderUrl("boards/XRPLib/<dir>/xrplib.zip")` for the newest version in `boards/XRPLib/index.json` (XRPWeb `resolveLatestXrplibZipUrl`, kept); missing zip → skipped.
  - The Pyright worker starts once per page load and is shared by all Python tabs.
- Build integration: the site uses Vite with XRPWeb's Monaco-related Vite settings (Site, `vite.config.ts`: `worker.format: "es"`, `optimizeDeps` with `@codingame/esbuild-import-meta-url-plugin`, the `@monaco` chunk), so the `@codingame` packages, their workers and `.wasm` / CSS assets bundle as in XRPWeb. `PythonEditor` is imported only by the `/code` route (code-split). The e2e test below proves it; if it fails, open a `Bug` issue rather than switching editors silently.

### web/src/coding/PythonEditor.tsx

- `editorSelection(): {text, startLine, endLine} | null` (`web/src/coding/editor-selection.ts`, no Monaco import; #189): the selection of the mounted editor for the agent's page bridge; `null` without an editor or with an empty selection. The editor registers itself with `setSelectionReader(fn | null)`.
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
- `copyEntry(source, src, dst, isDir)` (#159): a file → `copyFile`; a folder → `mkdir(dst)` then every entry copied recursively (one `list` per folder). Refuses an existing `dst` (`FileOpError("exists")`) and a folder copied into itself or below itself (`FileOpError("into_itself")`).
- `moveEntry(source, src, dstFolder)` (#159): `source.rename(src, join(dstFolder, basename(src)))`. Refuses: same folder (no-op, returns `src`), an existing target (`exists`), a folder moved into itself or below (`into_itself`), a system path as `src` or `dstFolder` below a system path (`system`). Returns the new path.
- `freeCopyName(source, folder, name): Promise<string>` (#159): `name` if free in `folder`, else VS Code-style `"<stem> copy<ext>"`, then `"<stem> copy 2<ext>"`, `" copy 3"`… (`ext` = the last `.xxx` of a file name; folders have no extension). One `list(folder)`.
- `duplicate(source, path, isDir)` (#159): `copyEntry` to `freeCopyName(source, dirname(path), basename(path))` in the same folder; returns the new path.
- `paste(source, clip: {op: "copy" | "cut"; path: string; isDir: boolean}, folder)` (#159): `copy` → `copyEntry` to `freeCopyName(folder, basename)`; `cut` → `moveEntry(source, clip.path, folder)` (an existing name in `folder` is refused, not renamed). Returns the new path.
- `convertToPython(source, blocksPath, python, overwrite = false)` (#159; XRPWeb "Convert to Python"): writes `python` (the `.blocks` file's Python part, `blocksPython(text)` from `blocks-format.ts`) to the same path with `.py` instead of `.blocks`; refuses an existing target unless `overwrite`. Returns the `.py` path.
- `uploadFromComputer(source, folder, files: File[])`: each file (≤ 1 MB) written to `folder/<name>`; asks before overwriting (XRPWeb `uploadfiledlg`).
- `download(source, path, isDir, zipName?)` (#159, formerly `exportToComputer`): a file → downloads it under its name (XRPWeb "Export to PC"); a folder → a zip (`jszip`) of every file below it (system paths skipped unless the folder itself is one) with paths relative to the folder, named `<folder name>.zip` (the root `/` → `<zipName ?? "robot">.zip`).
- Name rules (all dialogs): no `/`, not empty, not starting with `.`; New File adds `.py` / `.blocks` if missing.

### web/src/coding/workspace-client.ts

- `class WorkspaceClient`, all calls under `/api/workspace/{robotId}` through Connection's `appRequest` (so errors arrive as `RobotError` / `RobotBusyError`):
  - `info(robotId) -> WorkspaceInfo` (`{path, syncRoot, isDefault, robotConnected, sharedWith: string[]}`, from `core/src/workspace/types.ts`), `list/read/write/rename/remove/mkdir` (local files), `status(robotId, refresh = false) -> FileStatus[]`, `pull(robotId, paths?: string[], force = false) -> SyncResult`, `upload(robotId, paths?: string[], force = false) -> SyncResult`, `deleteOnRobot(robotId, paths: string[]) -> SyncResult`, `openFolder(robotId)`.
  - `link(robotId, {path, syncRoot = ".", create = false}) -> WorkspaceInfo`; `pickFolder() -> string | null` (`POST /api/workspace/pick-folder`: the app's native folder chooser; `null` when cancelled).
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
  - `fontSize: number` (global, not per robot): default 14 (XRPWeb `DEFAULT_FONTSIZE`), +/− 1 per Ctrl/Cmd `=` / `-` press (#159), range 8–40, stored in `localStorage["xrpcode.fontSize"]`. Applies to Monaco, Blockly zoom and the console.
  - `clipboard: {op: "copy" | "cut"; path: string; isDir: boolean} | null` per robot key (#159; set by Cut/Copy, cleared after a cut is pasted).
  - `listings: Record<string, DirEntry[]>` (folder path → last listing) and `expanded: string[]` (expanded folders, default `["/"]`) per robot key (#198): the file tree's state, so it survives leaving the Code tab. Actions `setListing(robotKey, dir, entries)`, `setExpanded(robotKey, dirs)`.
  - `markdownPreview: boolean` (global, default `true`, stored in `localStorage["xrpcode.coding.mdPreview"]`, #159).
  - Actions: `openFile(path)`, `closeTab(path)`, `setText(path, text)`, `markSaved(path, text)`, `renameTab(old, new)` (also renames every tab under a renamed folder: `old/…` → `new/…`), `appendConsole(bytes)`, `setFontSize(n)`, `setClipboard(clip | null)`, `setMarkdownPreview(on)`.
- Console bytes are appended by a subscription made once per robot session (`session.onConsole`), started when the session appears in the store, not by the Console component.

### web/src/coding/CodingPanel.tsx

- `<CodingPanel robot: CurrentRobot>`.
- Layout (desktop): the panel fills its area exactly (`h-full`, inside Site's full-height shell; no page scrolling, the console's bottom edge is the window's bottom edge). File tree on the left, editor tabs in the center, console at the bottom. Both are **resizable by dragging a splitter** (decision 2026-12-03, issue #56): a 6 px handle between tree and editor (`role="separator"`, `aria-orientation="vertical"`, cursor `col-resize`) and one between editor and console (`aria-orientation="horizontal"`, cursor `row-resize`), highlighted in the brand color on hover/drag. Dragging uses Pointer Events with `setPointerCapture`. Tree width: default 240 px, clamped to 160–600 px; console height: default 30% of the window height, clamped to 80 px – 80% of the body. Both sizes are stored in `localStorage["xrpcode.coding.treeWidth"]` / `["xrpcode.coding.consoleHeight"]` (px) and restored. Arrow keys on a focused splitter move it by 16 px. The console's xterm refits on resize (fit addon on a `ResizeObserver`).
- **Phones** (`matchMedia("(max-width: 767px)")`): the editor is not rendered; the page shows a centered message with a large **laptop icon** (lucide `Laptop`): "Code on your laptop", then "Coding is done on a laptop. On a phone, use the Control page to drive and run programs." and a button-styled link "Open Control" to the Control subpage (`subpageHref(slug, "control")`). Tablets and computers get the normal layout.
- Toolbar (#159: no File or View menu; order #161): on the left `<RepoBar>` (repo mode), then in app mode **Open folder** (#172, right after the repo controls), the folder chip, **Upload all**, **Pull**, **Sync…** and the sync summary ("3 files to upload", "1 conflict"); on the right (`ml-auto`) **Save** then **Run** (F5) / **Stop** (shown while running), Run always last. All toolbar buttons are `btn-sm`.
- **Run state**: `running` starts from `session.running`; while it is true the panel checks `session.running` every 500 ms, so a run started before leaving the Code tab (or from elsewhere) also ends here (#198). When it ends, the tree refreshes.
- **Save** (#161) saves the **open file only** (like any editor; Run already saves every unsaved tab). Title: browser mode "Save this file to the robot (Ctrl+S)", app mode "Save this file (Ctrl+S); it is uploaded when the robot is connected".
- **Shortcuts anywhere on the Code page** (#161): a `window` `keydown` listener (added while the panel is mounted, ignored when `e.defaultPrevented`, e.g. already handled by Monaco) maps Ctrl/Cmd+S → Save and F5 → Run (Stop while running), with `preventDefault` so the browser's Save page dialog and reload never open. Works with focus in the tree, the Blockly editor or the console. File actions, Drivers…, Back up to ZIP… and Restore from ZIP… are in the file tree's right-click menu (`FileTree` below).
- **Font size** (#159): Ctrl/Cmd `=` (also `+`) and Ctrl/Cmd `-` anywhere in the panel change the store's font size by 1, Ctrl/Cmd `0` resets it to 14 (`preventDefault`, so the browser does not zoom). Monaco gets the same bindings (`addCommand`) so they work while the editor has focus.
- **Markdown preview** (#159): a `.md` tab shows `PythonEditor` (`language="markdown"`) on the left and `<MarkdownPreview text>` on the right, split by a vertical `Splitter` (preview width default 50% of the editor area, clamped 20–80%, stored in `localStorage["xrpcode.coding.mdPreviewWidth"]` as a fraction). The preview updates as you type (the tab's live text, re-rendered at most every 150 ms). An eye-icon toggle button at the right end of the tab strip (`aria-label="Toggle markdown preview"`, `aria-pressed`) is shown only for `.md` tabs and flips the store's `markdownPreview`; off = the editor fills the area.
- URL query `?open=<robot path>` (used by Control Panel's "Edit layout"): read with `useSearchParams()`; opens that file as a tab on mount (creating an empty tab if the file does not exist yet), then removes the parameter (`setSearchParams` with `{ replace: true }`).
- While `robot.session` is `null` in app mode, files can still be edited and saved locally (Save then only writes locally; Run is disabled with "Connect the robot to run").
- **Read only (#131)**: when Connection's `useLease(robotId).readOnly`, files already open stay readable but nothing can change or talk to the robot: editors are read-only (Monaco `readOnly: true`; the Blockly editor area is `inert` with `opacity-60`), the File tree's actions and drag-and-drop, Save, Run/Stop, New/Upload/Save As/Rename/Delete, Drivers, Backup/Restore, Upload all / Pull and console input are disabled (title "Read only: controlled by another device"), and the panel does no robot reads (the tree keeps its last listing; in app mode the local workspace files stay readable). The page is greyed below the toolbar (`opacity-90`) and Site's `<ReadOnlyBanner>` above it offers **Take over**; when the session becomes controller again everything re-enables and the tree refreshes once.
- After connect: `PluginManager.check` once.
- **Start launcher (#156)**: once per robot session (a module-level `WeakSet<RobotSession>`), when the session exists, the panel is not read-only (#131) and `session.running` is false, calls XRP local's `ensureStartLauncher(session)` (after `PluginManager.check`). Errors are logged with `console.warn` and ignored (retried on the next session). When it returns `changed: true`, the tree refreshes `/`; when it also returns a `message`, `<StartNotice message onDismiss>` shows it above the editor: an info bar (brand-tinted, `role="status"`) with the message and a **Got it** button that hides it. In app mode with a linked folder, a changed robot `/start.py` shows up in the sync summary as usual (nothing is pulled automatically).

### web/src/coding/FileTree.tsx

- `<FileTree source: FileSource; statuses?: Map<string, FileStatus>; onOpen(path)>`.
- **While a program runs** (#198; `running` prop, robot sources only: the robot's REPL is busy): nothing is listed, the last listing (store) stays, Refresh is disabled with the title "Stop the program to refresh the files", and with no listing yet the tree shows "Files are shown when the program stops.". When `running` becomes false the expanded folders are listed again. A listing that fails never replaces the last one.
- Lists `/` on mount and each folder when first expanded (no recursive listing). **Refresh** re-lists the expanded folders; the tree also re-lists the affected folder after every operation, and after a run ends (programs may write files).
- **Right-click menu** (`<FileMenu>`, #159): opens on right-click anywhere in the tree, including the empty area below the last entry (= the root folder `/`), and with Shift+F10 / the context-menu key on the focused entry. Positioned at the pointer, clamped to the viewport; closes on Escape, outside click, scroll or choosing an item. Items (separators between groups; disabled items are shown greyed):
  - **On a file**: Open · Rename… (F2) · Cut (Ctrl/Cmd+X) · Copy (Ctrl/Cmd+C) · Paste (into the file's folder; Ctrl/Cmd+V; disabled with an empty clipboard) · Duplicate (Ctrl/Cmd+D) · Convert to Python (`.blocks` only) · Download · Delete (Delete key) · in app mode Upload to robot / Get robot version.
  - **On a folder**: New File… · New Folder… · Upload Files here… · Paste · Rename… · Cut · Copy · Duplicate · Download folder · Delete.
  - **On the empty area (root)**: New File… · New Folder… · Upload Files here… · Paste · Download all files · Refresh · then **Drivers…**, **Back up to ZIP…**, **Restore from ZIP…** (formerly in the File menu).
  - New File… (`NewFileDialog`: name and type Python / Blockly / Markdown (#163); `withExtension(name, type)` in `file-ops.ts` appends `.py` / `.blocks` / `.md` unless the name already ends with it; a Markdown file starts empty and opens with its preview) and New Folder… create in the clicked folder (root for the empty area; a file's own folder for a file) and open a new file as a tab. Upload Files here opens `UploadFilesDialog` for that folder.
  - Rename uses the existing rename dialog (name rules as before) and renames open tabs (`renameTab`, including tabs under a renamed folder).
  - Cut / Copy put the entry into the store's `clipboard` (a cut entry is shown at 50% opacity until pasted or the clipboard changes); Paste calls `file-ops` `paste` into the target folder, opens nothing, renames open tabs on a cut, and clears the clipboard after a cut. Duplicate calls `duplicate`. Errors (`exists`, `into_itself`, `system`) show as the tree's inline error line ("A file with that name already exists.", "A folder cannot be moved into itself.", "System files cannot be changed.").
  - Convert to Python: reads the `.blocks` file, `convertToPython`; if the `.py` exists, `ConfirmDialog` "Replace <name>.py?" then `overwrite`; then opens the `.py` tab. Python → Blocks is not offered (no general conversion exists).
  - Download / Download folder / Download all files call `file-ops` `download` (root zip named after the robot slug).
  - Delete asks with `ConfirmDialog` ("Delete <name>?" / for a folder "Delete <name> and everything in it?"), then removes it and closes its tabs (and tabs below a folder).
- **Drag and drop** (#159): entries are draggable (`draggable`, HTML5 DnD with a custom `application/x-xrpcode-path` type); dropping onto a folder row or onto the empty area (root) calls `moveEntry` (open tabs follow); the drop target row is highlighted while hovering; dropping onto the entry's own folder does nothing. Dropping files from the computer still uploads them into the folder (or root) as before.
- **Keyboard** (#159): tree rows are focusable (roving `tabIndex`, Up/Down moves, Right/Left expands/collapses folders, Enter opens). With a row focused: F2 Rename, Delete Delete, Ctrl/Cmd+C / X / V / D Copy / Cut / Paste / Duplicate.
- **Row icons** (#161): every row ends with one fixed-width icon slot (`w-4`, centered) so icons line up in one column: lucide `Lock` (13 px, muted, `title="Read-only"`) for system paths, lucide `Power` (13 px, brand) for the start file; app-mode status chips come after the slot.
- **System paths** are shown greyed and read-only, collapsed: Rename, Cut, Delete, Paste into them and dragging them are disabled (Copy and Download stay enabled); `/main.py` (the boot launcher, #156) shows a small "boot launcher" hint on hover (`title`).
- **Start file badge** (#156): the entry `/start.py`, or `/start.blocks` when there is no `/start.py`, shows a small "runs at boot" badge (lucide `Power` icon, `title="Runs when the robot turns on"`).
- **Read only (#131)**: every changing item, drag and drop and the shortcuts are disabled; Open, Copy and Download stay enabled.
- App mode: each file shows its `FileStatus.state` as a badge (see `core/src/workspace/types.ts`).
- **Storage bar** (XRPWeb `calculateAvailableSpace`): a footer bar "used / total" from one `session.exec("import os;s=os.statvfs('/');print(s[0]*s[2],s[0]*s[3])")` (total, free), read on connect and after writes that came from this panel. Red above 90% used.

### web/src/coding/FileMenu.tsx

- `<FileMenu x y items: MenuItem[] onClose>` where `MenuItem = {label: string; shortcut?: string; disabled?: boolean; onSelect(): void} | "separator"`: a fixed-position `role="menu"` panel (items `role="menuitem"`, shortcut text right-aligned and muted), clamped inside the viewport, first enabled item focused, Up/Down/Home/End move focus, Enter selects, Escape / outside pointerdown / window scroll / blur close it. Rendered in a portal on `document.body`. `FileTree` builds the item lists described above.

### web/src/coding/MarkdownPreview.tsx

- `<MarkdownPreview text fontSize>`: renders `text` with `react-markdown` + `remark-gfm` (tables, task lists, strikethrough), styled with the same markdown typography as Agent's `ChatView` (headings, lists, code, tables), scrollable, `aria-label="Markdown preview"`. Links open in a new tab (`target="_blank" rel="noreferrer"`); raw HTML is not rendered (react-markdown default). Images whose `src` is relative are not loaded (robot files are not URLs): their alt text is shown in muted italics.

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
  5. Runs the **open file only** (#156): `runFile` never writes `/main.py` (the former `buildMainLauncher` / `lastBootPath` are removed; XRP local's `MAIN_LAUNCHER` replaces the launcher). Writes a local marker line into the console (`\r\n[Run] /path\r\n`, dimmed; not sent to the robot), then `session.run(path, bytes => store.appendConsole(bytes))`. While it runs, the toolbar and Site's top bar show Stop (→ `session.stop()`).
  6. When the run ends: the file tree refreshes the expanded folders.
  - If `session.running` is already true, Run is disabled.
  - `RobotBusyError` from another client → message "The robot is busy (another device is controlling it)".
- The start file runs at boot (XRP local's `ensureStartLauncher`, called by `CodingPanel`); to change what boots, the user edits `/start.py`.

### Save

- Browser mode: `RobotFileSource.write(path, text)`; on success `markSaved` and `deleteDraft`.
- App mode: `WorkspaceFileSource.write` (local), then if the robot is connected `upload(robotId, [path])`. A conflict opens `<ConflictDialog>`; the local save is kept either way.

### App-mode toolbar, LinkFolderDialog, SyncDialog

- Toolbar (app mode, robot id known): a **folder chip** showing the linked folder's base name (and `/<syncRoot>` when not `.`), title = full path, plus "shared with N other robots" when `sharedWith` is not empty; clicking it opens `<LinkFolderDialog>`. Next to it: **Upload**, **Pull**, **Sync…** (opens `<SyncDialog>`) and the sync summary (**Open folder** sits after the repo controls, #172) (`N to upload · M to pull · K conflicts`).
- `<LinkFolderDialog robotId slug info onLinked(info) onClose>`:
  - Shows the current folder. Fields: **Folder** (text input, absolute path) with **Choose…** (`pickFolder()`; fills the input), **Sync root** (text, default `.`; "Only this subfolder is copied to the robot"), and a checkbox **Create the folder if it does not exist**. A hint lists what is never uploaded (dot files and folders, `node_modules`, `__pycache__`, `venv`, `README.md`, `AGENTS.md`, `CLAUDE.md`, `LICENSE`, and `.xrpignore` patterns).
  - **Link** → `link(robotId, …)`; errors (`not_found`, `not_a_directory`, `invalid_sync_root`) are shown in the dialog. On success calls `onLinked(info)`; the panel closes all tabs of this robot (their paths may not exist in the new folder), refreshes the tree, and opens `<SyncDialog first>`.
- `<SyncDialog robotId session first? onClose onChanged>`:
  - Loads `status(robotId, refresh = true)` when a session exists (else `status(robotId)`, states `unknown`, and a note "Connect the robot to compare"). Lists every file whose state is not `synced`, grouped by state with the same badges as the tree, each with a checkbox (all checked by default).
  - `first` (right after linking): a banner "This folder and the robot differ. Choose which side wins:" with **Upload folder → robot** (`upload(robotId, undefined, true)`), **Pull robot → folder** (`pull(robotId, undefined, true)`), or review per file below.
  - Actions on the checked files: **Upload** (`upload(robotId, paths, true)`; for `robot_only` files nothing happens), **Pull** (`pull(robotId, paths, true)`; for `local_only` files nothing happens), **Delete on robot** (only `robot_only` files; asks "Delete N files on the robot? This cannot be undone." first; `deleteOnRobot`). After each action the list reloads and `onChanged()` is called (the panel reloads open tabs from the source and refreshes the tree).
  - Clicking a file name shows a read-only Monaco diff (local left, robot right; robot content via `session.readFile`, local via the workspace source; missing side = empty) under the list.

### web/src/coding/ConflictDialog.tsx

- Shows local vs robot side by side with a Monaco diff editor (`monaco.editor.createDiffEditor`, read-only; robot content fetched with `session.readFile` only when the dialog opens). Actions: **Keep mine** (`upload(robotId, [path], force=true)`), **Use robot version** (`pull(robotId, [path])` and reload the tab), **Cancel**.

### Repo mode (#157)

#### web/src/coding/repo/sha1.ts

- `sha1Hex(data: Uint8Array): string`: pure TypeScript SHA-1 (FIPS 180-4), lowercase hex. Never uses `crypto.subtle` (missing in insecure contexts such as `http://<robot-ip>`, bug #154).
- `gitBlobSha(data: Uint8Array): string`: `sha1Hex("blob " + data.length + "\0" + data)` (the id GitHub's tree API reports for a file).

#### web/src/coding/repo/github.ts

All requests go to `https://api.github.com` with `Accept: application/vnd.github+json` and `X-GitHub-Api-Version: 2022-11-28`, without credentials (GitHub allows these CORS requests); raw files come from `https://raw.githubusercontent.com`. Unauthenticated limit: 60 API requests per hour per IP address.

- `interface RepoRef { owner: string; repo: string; branch: string | null; root: string }` (`root` = subfolder inside the repo, no leading/trailing `/`, `""` = whole repo).
- `parseRepoUrl(input: string): RepoRef | null`: trims; accepts `https://github.com/<o>/<r>`, with or without `https://`, `www.`, a trailing `/` or `.git`, `git@github.com:<o>/<r>.git`, `<o>/<r>`, and `https://github.com/<o>/<r>/tree/<branch>/<sub/dir>` (branch = the first segment after `tree`; root = the rest). Owner/repo must match `[A-Za-z0-9_.-]+`. Anything else → `null`.
- `class GitHubError extends Error { code: "not_found" | "rate_limited" | "too_large" | "network" | "bad_link" | "http"; resetAt?: number }` (`bad_link`: `linkRepo` got input that `parseRepoUrl` rejects). A `404` (missing or private repository/branch) → `not_found`; a `403`/`429` with `x-ratelimit-remaining: 0` → `rate_limited` with `resetAt` = `x-ratelimit-reset` × 1000; a fetch rejection → `network`; other non-2xx → `http`.
- `getRepo(owner, repo): Promise<{defaultBranch: string; private: boolean}>`: `GET /repos/{o}/{r}`.
- `getBranchHead(owner, repo, branch): Promise<string>`: `GET /repos/{o}/{r}/commits/{branch}` with `Accept: application/vnd.github.sha` → the commit SHA (response text, trimmed). Results are cached in memory per `owner/repo/branch` for 60 s, so checking a classroom of robots costs one request a minute (`clearHeadCache()` for tests; Sync passes `fresh = true` to bypass the cache).
- `getTree(owner, repo, sha): Promise<{path: string; sha: string; size: number}[]>`: `GET /repos/{o}/{r}/git/trees/{sha}?recursive=1`, blob entries only (`type === "blob"`); `truncated: true` → `too_large`.
- `getRawFile(owner, repo, sha, path): Promise<Uint8Array>`: `GET https://raw.githubusercontent.com/{o}/{r}/{sha}/{path}` (each path segment `encodeURIComponent`-ed); `404` → `not_found`.
- `githubErrorMessage(e: unknown): string`: `not_found` → "Repository or branch not found. Without the XRPVibe app only public repositories work."; `rate_limited` → "GitHub's limit for this network was reached. Try again after <local time of resetAt, HH:MM>."; `too_large` → "This repository is too large to sync."; `network` → "Could not reach GitHub. Check the internet connection."; `bad_link` → "Not a GitHub repository link."; otherwise "GitHub error (<status>)."

#### web/src/coding/repo/repo-sync.ts

- `REPO_FILE = "/lib/xrpcode/repo.json"` (inside XRP local's system folder: read-only in the tree, never synced or backed up, kept on service updates).
- `interface RepoLink { version: 1; url: string; owner: string; repo: string; branch: string; root: string; commit: string | null; files: Record<string, string> }`: `url` as the user typed it (normalized to `https://github.com/<o>/<r>`), `commit` = last synced commit (null right after linking), `files` = robot path → Git blob SHA of every file the last Sync wrote or found identical. Unknown keys are kept.
- `readRepoLink(session): Promise<RepoLink | null>`: one `readFile(REPO_FILE)`; missing file → `null`; invalid JSON or a missing `owner`/`repo`/`branch` → `null` (treated as custom code). `writeRepoLink(session, link)`: `mkdir("/lib/xrpcode")` then `writeFile` (2-space JSON). `unlinkRepo(session)`: removes `REPO_FILE` (robot files stay).
- `robotPathFor(link, repoPath): string | null`: `repoPath` must be inside `root` (or `root` is `""`); returns `"/" + repoPath.slice(root ? root.length + 1 : 0)`; outside the root → `null`.
- `type RepoCheck = {state: "custom"} | {state: "up_to_date"; link: RepoLink; head: string} | {state: "update_available"; link: RepoLink; head: string} | {state: "error"; link: RepoLink; message: string}`.
- `checkRepo(session): Promise<RepoCheck>`: `readRepoLink`; `null` → `custom`; else `getBranchHead` (cached) and compare with `link.commit`. GitHub errors → `error` with `githubErrorMessage`. Never reads other robot files (minimal robot rule).
- `interface SyncPlan { link: RepoLink; head: string; writes: {path: string; repoPath: string; sha: string}[]; deletes: string[]; overwrites: string[]; skipped: {path: string; reason: "system" | "too_large"}[]; files: Record<string, string> }`.
- `planSync(session, link): Promise<SyncPlan>`:
  1. `head = getBranchHead(..., fresh = true)`, `tree = getTree(head)`.
  2. Candidate files: tree blobs whose `robotPathFor` is not `null`; relative to the root, dropped when `createIgnoreMatcher(xrpignore)` ignores them (`xrpignore` = the root's `.xrpignore` fetched with `getRawFile` when the tree has it, else `null`). A robot path that `isSystemPath` (e.g. a repo `main.py` → `/main.py`, the boot launcher) → `skipped: system`; a blob over 1 MB → `skipped: too_large`.
  3. One `listDir` per folder involved gives which files exist. Read and hash (`gitBlobSha`) only the robot files that may change (#163, robot reads over Bluetooth/USB are slow): a candidate whose tree SHA differs from `link.files[path]` (changed in the repo, or never synced), and every `link.files` path that is no longer a candidate. A candidate whose tree SHA equals `link.files[path]` and that exists on the robot is **not read**: it counts as up to date (an edit made on the robot to a file the repo did not change is not reverted, just as an unchanged commit shows "Up to date"). A missing one is written.
  4. `writes` = candidates whose robot hash differs from the tree SHA (or missing on the robot). `overwrites` = the subset whose robot file exists and was **not** what the last Sync wrote (`link.files[path]` missing or different from the robot hash): files edited on the robot since the last sync, or robot files that never came from the repo.
  5. `deletes` = paths in `link.files` that are no longer candidates and whose robot file still has the hash Sync wrote (an edited one is kept and simply forgotten).
  6. `files` = every candidate path → tree SHA.
- `applySync(session, plan, onProgress?: (done, total) => void): Promise<{written: number; deleted: number}>`: for each write, `getRawFile(owner, repo, head, repoPath)` (#163: downloads run up to 4 files ahead of the one being written, so GitHub fetches overlap robot writes; writes stay sequential, in plan order) then writes it through a `RobotFileSource` (whose `write` creates missing parent folders); then `session.remove` each delete; finally `writeRepoLink` with `commit = head`, `files = plan.files` (written last, so an interrupted Sync stays "update available" and is redone).
- `linkRepo(session, input: string, branch?: string, root?: string): Promise<RepoLink>`: `parseRepoUrl` (null → `GitHubError("bad_link")`); `getRepo` for the default branch when neither `branch` nor the URL gives one; verifies the branch with `getBranchHead`; writes `{commit: null, files: {}}` (or keeps `files` when the same repo was already linked) and returns it.

#### web/src/coding/repo/RepoBar.tsx and RepoDialogs.tsx

- `<RepoBar robot: CurrentRobot; readOnly: boolean; appMode: boolean; robotId: string | null; onSynced(): void>` in the toolbar (after Run/Stop), both modes, hidden on phones (`hidden sm:flex`). `onSynced` (CodingPanel) refreshes the tree, reloads open tabs without unsaved edits and, in app mode, the sync status. It runs `checkRepo(session)` once per robot session when the panel is not read-only and `session.running` is false (again after Link/Sync/Unlink; a **Check again** item re-runs it):
  - `custom`: a small secondary button **Connect GitHub repo** (lucide `GitBranch`, `btn-sm`, never truncated) → `<LinkRepoDialog>`.
  - Linked: a chip `owner/repo` (plus `@branch` when the branch is not `main` or `master` and `/root` when set; `title` = the URL) with a state: "Up to date" (muted, check icon), "Update available" (brand color, dot) or "Can't check" (warning, `title` = message). Next to it a **Sync** button (primary when an update is available; also allowed when up to date, to repair edited files). The chip opens a menu: Open on GitHub (new tab), Change… (`<LinkRepoDialog>` prefilled), Check again, Unlink (confirm "Unlink this robot from <owner/repo>? Files on the robot stay."; `unlinkRepo`).
  - Disabled with the read-only title while read-only (#131) or without a session; Sync is disabled while a program runs ("Stop the program to sync").
- `<LinkRepoDialog session initial? onLinked(link) onClose>` (#161: one field only): **Repository link** (URL or `owner/repo`; placeholder `https://github.com/owner/repo`), with the hint "For a branch or a subfolder, paste its GitHub link (…/tree/<branch>/<folder>)." Branch and subfolder come only from the link (`parseRepoUrl`). **Change…** prefills `https://github.com/<o>/<r>`, plus `/tree/<branch>` when the branch is not `main`/`master` or a root is set, plus `/<root>`. Hint: "Without the XRPVibe app, only public repositories work, and Sync only copies GitHub → robot. Your files that are not in the repo are never touched." **Link** → `linkRepo`; errors shown inline (`githubErrorMessage`). On success → `onLinked`, which immediately opens `<RepoSyncDialog>`.
- `<RepoSyncDialog session link onDone(result) onClose>`: shows "Checking…" while `planSync` runs, then:
  - Nothing to do (`writes` and `deletes` empty): writes the link (commit = head) and shows "Already up to date." with **Close**.
  - Otherwise a summary "Sync <owner/repo> (<head first 7 chars>): N files to update, M to remove", the file lists (collapsible), the skipped files with reasons ("main.py is the boot launcher: put the boot program in start.py"), and when `overwrites` is not empty a warning (warning style): "These files were changed on the robot and will be overwritten:" + list + "To keep them, push them with the XRPVibe app first." Buttons **Cancel** / **Sync** (or **Overwrite and sync** when there are overwrites).
  - While applying: a progress bar "Writing 3 of 12 files…"; then "Synced: N updated, M removed." and `onDone` (the panel refreshes the tree and reloads every open tab that is not dirty from the source; dirty tabs are kept).
- **App mode (#172)**: the repo controls look exactly like browser mode; there is no separate Git pull button, no Git branch/ahead/behind indicator and no **Clone from GitHub…** in `<LinkFolderDialog>`. Additions:
  - **Open folder** (lucide `FolderOpen`, `btn-sm`, icon + label) right after the RepoBar chip/Sync (or after **Connect GitHub repo**), app mode with a robot id only: `workspaceClient.openFolder(robotId)` opens the robot's linked project folder in Explorer / Finder. (It moves here from the folder-chip group; it is not repeated there.)
  - **Commit & push…** as an item in the repo chip's menu (after Check again), app mode only, enabled when `workspaceClient.gitStatus(robotId).isRepo` (else disabled with title "The linked folder is not a Git repository"). Opens `<CommitPushDialog>`: message (default "Update from XRPCode"; props `initialMessage`, `initialSetup` let the agent's page bridge open it at a setup step, #191), note "Commits every change in <folder>/<syncRoot> and pushes to <remote>"; **Commit & push** → `gitPush(robotId, message)`. After a push, robots linked to the repo show "Update available" (the robot that pushed too: its Sync then finds every file identical and only records the new commit).
  - **Git setup prompt**: when the push fails with `HttpError` code `git_identity` or `git_auth` (see `git.ts`), the dialog switches to a setup view instead of the raw error:
    - `git_identity` ("Git needs your name and email for commits"): fields Name and Email, **Save and push** → `workspaceClient.gitIdentity({name, email})` then retries the push.
    - `git_auth` ("Sign in to GitHub so XRPVibe can push"): **Sign in to GitHub** → `workspaceClient.gitLogin()` (opens the browser through Git Credential Manager), then **Try again** retries the push. When the app answers `501 gcm_missing`, the view shows instead: "Install Git for Windows (includes Git Credential Manager), or sign in once with GitHub Desktop, then try again." with links to https://git-scm.com/downloads and https://desktop.github.com.
    - Any other error: shown verbatim (last 20 lines).

#### core/src/workspace/ignore-match.ts

- `createIgnoreMatcher(xrpignore: string | null): (relPath: string, isDir: boolean) => boolean`: exactly the built-in rules and the `.xrpignore` pattern rules described under `app/src/workspace/ignore.ts` (moved here unchanged so the website can use them; a path is also ignored when one of its parent folders is). Pure, no I/O.

#### core/src/workspace/git-types.ts

- `interface GitStatus { isRepo: boolean; branch: string | null; remote: string | null; ahead: number; behind: number; dirty: boolean }`.

#### app/src/workspace/git.ts

- Runs `git` with `execFile` (never a shell), `cwd` = the folder, env `GIT_TERMINAL_PROMPT=0` (never waits for a password prompt; the user's credential helper / SSH agent still work), timeout 120 s, max buffer 4 MB. `git` missing → `HttpError(501, "git_missing", "Git is not installed")`; a non-zero exit → `HttpError(502, "git_failed", <last 20 lines of stderr+stdout>)`.
- `gitStatus(dir): Promise<GitStatus>`: `git rev-parse --is-inside-work-tree` (failure → `{isRepo: false, …nulls, 0, 0, false}`), `git rev-parse --abbrev-ref HEAD`, `git remote get-url origin` (none → `null`), `git status --porcelain=v1 --branch` (ahead/behind from the `## …[ahead N, behind M]` line, `dirty` = any other line). No network access (no fetch), so it is fast.
- `gitCommitPush(dir, syncDir, message)`: `git add -A -- <syncDir>`; `git commit -m <message>` (exit 1 with "nothing to commit" is not an error); `git push`.
- `gitCommitPush` error mapping (#172): a failing `git commit` whose output contains "Please tell me who you are" or "empty ident name" → `HttpError(412, "git_identity", "Git needs your name and email")`; a failing `git push` whose output matches `/Authentication failed|could not read Username|Permission denied \(publickey\)|terminal prompts disabled|403/i` → `HttpError(412, "git_auth", "Sign in to GitHub to push")`.
- `gitSetIdentity(name, email)`: `git config --global user.name <name>` and `git config --global user.email <email>` (both non-empty, ≤ 200 chars; email must contain "@", else `400 invalid_identity`).
- `gitLogin()`: `git credential-manager github login` (timeout 300 s; it opens the browser and waits for the user). Exit status of an unknown subcommand / `git: 'credential-manager' is not a git command` → `HttpError(501, "gcm_missing")`.

#### app/src/workspace/api.ts additions (#157)

- `GET /:robotId/git` → `GitStatus` for the robot's linked folder.
- `POST /:robotId/git/push` `{message: string}` (non-empty, ≤ 200 chars) → `GitStatus`. Commits only the sync directory (`join(folder, syncRoot)`).
- `POST /git/identity` `{name, email}` → `204` (`gitSetIdentity`); `POST /git/login` → `204` (`gitLogin`) (#172).
- Removed in #172: `POST /:robotId/git/pull` and `POST /git/clone` (and `gitPull`, `gitClone`).
- `WorkspaceClient` gains `gitStatus(robotId)`, `gitPush(robotId, message)`, `gitIdentity({name, email})`, `gitLogin()` (`openFolder(robotId)` → the existing `POST /:robotId/open-folder`).

### core/src/workspace/types.ts

- `type SyncState = "synced" | "local_changed" | "robot_changed" | "conflict" | "local_only" | "robot_only" | "unknown"`.
- `syncState(local: string | null, robot: string | null | undefined, base: string | null): SyncState` (hashes; `null` = file missing on that side, `undefined` = no robot scan yet):
  - `unknown`: `robot === undefined`. `synced`: local == robot (both present). `local_changed`: robot == base ≠ local. `robot_changed`: local == base ≠ robot. `conflict`: all three differ (or base missing and local ≠ robot). `local_only` / `robot_only`: missing on one side (deletions are not synced in v1, see below).
- `interface FileStatus { path: string; state: SyncState; localSize: number | null; robotSize: number | null }`.
- `interface SyncResult { done: string[]; conflicts: string[]; errors: Record<string, string> }`.
- `type WorkspaceEvent = {type: "changed"; paths: string[]} | {type: "status"; files: FileStatus[]} | {type: "linked"; info: WorkspaceInfo}`.
- `interface WorkspaceInfo { path: string; syncRoot: string; isDefault: boolean; robotConnected: boolean; sharedWith: string[] }` (`path`: absolute folder; `syncRoot`: POSIX relative path, `.` = whole folder; `isDefault`: the folder is the default `workspacesDir()/<slug>`; `sharedWith`: ids of the other robots linked to the same folder).

### app/src/workspace/snippets.ts

MicroPython strings for the robot (output rules of Connection's snippets: one compact line per item, < 160 characters, for Bluetooth; strings embedded with `JSON.stringify`).

- `snippetWalk(root = "/", skip = SYSTEM_PATHS)`: prints `path\tsize` for every file under `root`, recursively with `os.ilistdir`, skipping the system paths.
- `snippetHash(paths: string[])`: for each path prints `path\t<sha256 hex>` (reads in 512-byte chunks with `hashlib.sha256`; prints `path\t-` if missing). Called only for files whose size equals the base size (a size difference already proves a change), so the robot hashes as little as possible.
- `parseLines(stdout) -> [string, string][]`: splits the tab-separated lines.

### app/src/workspace/syncdb.ts

- Stored at `dataDir()/sync/<robotId>.json` (never inside the user's folder): `{"version": 2, "robotId": "<id>", "folder": "<absolute path>", "syncRoot": "<rel>", "files": {"<path>": {"base": "<sha256>", "size": n, "robotHash": "<sha256>|null|\"size:<n>\"", "robotSize": n|null}}, "robotScannedAt": <unix ms>|null}`.
- `robotHash` is `"size:<n>"` (matches no real hash) when the scan did not hash the file because its size alone proves it differs from the base and from the local copy.
- `class SyncDb(path, robotId, folder, syncRoot)`: `load()` (App shell's `readJsonFile`, fallback empty; when the stored `folder` or `syncRoot` differs from the constructor's, or `version` is not 2, the state starts empty: bases from another folder mean nothing), `save()` (`writeJsonFile`), `setBase(path, sha, size)`, `setRobot(path, sha | null, size | null)`, `forget(path)`, `get(path)`, `paths()`.

### app/src/workspace/ignore.ts

- `class IgnoreRules`: decides which paths of the sync directory are not part of the robot's files. Ignored paths are not listed, not hashed, not uploaded and not pulled (a robot file matching a rule is also left alone).
  - Built-in rules: any path segment starting with `.` (`.git/`, `.vscode/`, `.xrpignore`, `.DS_Store`), any segment named `node_modules`, `__pycache__`, `venv`, `env`; and at the top of the sync directory the files `README.md`, `AGENTS.md`, `CLAUDE.md`, `LICENSE`, `LICENSE.md`, `LICENSE.txt`. `*.tmp` files (atomic writes in progress) are ignored too.
  - `.xrpignore` at the top of the sync directory, gitignore-lite: one pattern per line; empty lines and lines starting with `#` are skipped; a trailing `/` matches directories only; a pattern without `/` (other than a trailing one) matches a segment at any depth; a pattern with a `/` is relative to the sync directory (a leading `/` is dropped); `*` matches any characters except `/`, `?` one character, `**` any number of segments. No negation (`!` lines are skipped).
  - The matching (built-in rules and patterns) is core's `createIgnoreMatcher(xrpignoreText)` (#157); `IgnoreRules` only reads `.xrpignore` and keeps the matcher.
  - `static async load(syncDir): Promise<IgnoreRules>`; `ignored(relPath: string, isDir: boolean): boolean` (a path is also ignored when one of its parent folders is); `reload()` is called by the watcher when `.xrpignore` changes.
  - `SYSTEM_PATHS` are handled separately (never synced, as before).

### app/src/workspace/links.ts

- `dataDir()/workspaces.json`: `{"version": 1, "links": {"<robotId>": {"folder": "<absolute path>", "syncRoot": "<rel>", "isDefault": true|false}}}` (App shell's `readJsonFile` / `writeJsonFile`).
- `class LinkStore(path)`: `load()`, `get(robotId) -> Link | null`, `set(robotId, link)` (saves), `robotsFor(folder) -> string[]` (ids linked to the same folder, compared after `path.resolve` and, on Windows/macOS, case-insensitively), `all()`.
- `normalizeSyncRoot(rel: string): string`: trims, converts `\` to `/`, strips leading `./` and trailing `/`; empty → `.`; rejects absolute paths and `..` segments (`HttpError(400, "invalid_sync_root")`).

### app/src/workspace/workspace.ts

- `class Workspace`
  - `constructor(folder: string, syncRoot: string, robotId: string, getSession: () => RobotSession | null, dbPath: string)`; `root` = `join(folder, syncRoot)` (the sync directory); `init()` creates the sync directory if missing, loads `SyncDb` (at `dbPath`) and `IgnoreRules`; `close()` stops watchers; `robotConnected` getter; `folder` and `syncRoot` getters.
  - Local file ops on `root` (`node:fs/promises`): `list(path) -> DirEntry[]` (ignored entries left out), `read(path) -> Uint8Array`, `write(path, data)` (App shell's `writeFileAtomic`), `rename`, `remove`, `mkdir`. Paths are validated with `resolveInside(root, path)`: no `..` segments, no absolute or drive paths; otherwise `HttpError(400, "invalid_path")`. Writing an ignored path is allowed (the user asked for it) but it is never synced.
  - `scanRobot(): Promise<void>`: one `snippetWalk` via `session.exec`, then `snippetHash` (20 paths per call) for the files whose robot size equals the base size or the local copy's size (those may already be identical), then stores the results in `SyncDb`. Throws `RobotBusyError` while a program runs (from the session). No session → `HttpError(409, "robot_not_connected")`.
  - `status(refresh = false): Promise<FileStatus[]>`: local SHA-256 hashes (`node:crypto`, cached by `(mtimeMs, size)`), robot data from the last scan, state from `syncState`; `refresh` calls `scanRobot()` first.
  - `pull(paths?: string[]): Promise<SyncResult>`: no `paths` = every file whose state is `robot_changed` or `robot_only` (never overwrites `local_changed` or `conflict` files; those are listed in `conflicts`). With explicit `paths` (the user's choice, e.g. the conflict dialog's "Use robot version") the files are overwritten whatever their state. Reads with `session.readFile`, writes locally, sets base.
  - `upload(paths?: string[], force = false): Promise<SyncResult>`: no `paths` = every `local_changed` / `local_only` file plus `conflict` files (which land in `conflicts` unless `force`). Before writing a file, re-hashes that one robot file (one `snippetHash`) unless the scan is < 5 s old; if it differs from base and `force` is false → `conflicts`. Writes with `session.writeFile` (atomic on the robot), creates parent folders with `mkdir`, sets base and robot hash.
  - `pull(paths, force)` / `upload(paths, force)` with `force` and explicit `paths` overwrite whatever the state (used by the Sync dialog; `pull` without `force` keeps the old rule above for automatic pulls).
  - Deletions are never propagated automatically: deleting locally (in an IDE or by switching Git branches) makes the file `robot_only`; `deleteOnRobot(paths: string[]): Promise<SyncResult>` removes only files whose state is `robot_only` (others go to `errors` with `"not robot_only"`), with `session.remove`, then forgets them in `SyncDb`.
  - Status, scan, pull and upload skip ignored paths on both sides.
  - `watch(onEvent: (e: WorkspaceEvent) => void): () => void`: `fs.watch(root, {recursive: true})` (native on Windows and macOS), changes batched for 200 ms into one `changed` event (paths relative to `root`, ignored paths left out, root-folder self-events such as macOS FSEvents reporting `basename(root)` when no such child exists ignored; a change to `.xrpignore` reloads the rules and reports `changed` with `[]`), so files written by an agent appear in the browser at once.
- First creation: when the **default** folder is created for a robot that has files, the app does an initial `pull()` the first time the robot is connected (all files are `robot_only`, so nothing local is overwritten). Linking a user-chosen folder never pulls or uploads by itself.

### app/src/workspace/manager.ts

- `class WorkspaceManager`
  - `constructor(connections: ConnectionManager, root: string, data: string = dataDir())` (`root` = parent of default folders, `workspacesDir()`; `data` holds `workspaces.json` and `sync/`).
  - `workspace(robotId: string): Promise<Workspace>`: the linked folder from `LinkStore`. A robot with no link (unknown robots → `HttpError(404, "unknown_robot")`) gets the default folder `root/<formatSlug(name, shortId)>` (suffix `-2`, `-3`, … if a folder with that name exists and is linked to another robot or is not empty), stored with `isDefault: true`. Folders are never renamed or moved (a renamed robot keeps its folder).
  - `link(robotId, {folder, syncRoot = ".", create = false}): Promise<WorkspaceInfo>`: `folder` must be absolute (`HttpError(400, "invalid_path")`); a missing folder → `HttpError(404, "not_found")` unless `create` (then `mkdir -p`); a file → `HttpError(400, "not_a_directory")`; `normalizeSyncRoot`. Closes the robot's current `Workspace`, deletes its old sync state file, stores the link (`isDefault: false`, or `true` when `folder` equals the robot's default folder), creates the new `Workspace` and broadcasts `{type: "linked", info}` to that robot's event subscribers. Nothing is synced.
  - `info(robotId): Promise<WorkspaceInfo>`.
  - `connections.onSession(...)`: on the first connect of a robot with no link, creates the default folder and schedules the initial pull.
  - `path(robotId): Promise<string>` (the linked **folder**, i.e. the repo root, used as the agents' working directory); `syncDir(robotId): Promise<string>` (`join(folder, syncRoot)`); `idle(): Promise<void>` resolves when the initial pulls started so far finished (tests).
  - `close()`: stops every watcher (called by App shell's `stop()`).

### app/src/workspace/api.ts

- `workspaceRoutes(manager: WorkspaceManager, opts?: {openPath?: (path) => Promise<unknown>; pickFolder?: () => Promise<string | null>}): FastifyPluginAsync`, registered at `/api/workspace`. Errors go through App shell's error handler (`409` busy, `404` unknown robot, `400` invalid path).
  - `GET /:robotId` → `WorkspaceInfo`.
  - `POST /:robotId/link` `{path, syncRoot?, create?}` → `WorkspaceInfo`.
  - `POST /pick-folder` → `{path: string | null}` through the injected `opts.pickFolder()` (App shell passes Electron's `dialog.showOpenDialog({properties: ["openDirectory", "createDirectory"]})`, brought to the front; `501 not_supported` when not injected).
  - `POST /:robotId/delete-on-robot` `{paths}` → `SyncResult`.
  - `GET /:robotId/files?path=` → `DirEntry[]`; `GET /:robotId/file?path=` → `application/octet-stream`; `PUT /:robotId/file?path=` (raw body) → `204`; `DELETE /:robotId/file?path=` → `204`; `POST /:robotId/rename` `{src, dst}`; `POST /:robotId/mkdir` `{path}`.
  - `GET /:robotId/status?refresh=0|1` → `FileStatus[]`.
  - `POST /:robotId/pull` `{paths?, force?}` → `SyncResult`; `POST /:robotId/upload` `{paths?, force?}` → `SyncResult`.
  - `POST /:robotId/open-folder` → Electron `shell.openPath` (injected, so tests need no Electron).
  - `GET /:robotId/events` (WebSocket) → `WorkspaceEvent` JSON; the watcher runs only while at least one socket is open.

## Tests

### tests/web/coding/blocks-format.test.ts

- `parseBlocks(serializeBlocks(py, json))` returns `json`; a file containing the marker twice uses the last; a bare `{"blocks":{...}}` file parses; plain Python returns `null`.
- `timestamp(new Date(2026, 10, 20, 17, 5, 9))` is `2026-11-20 17:05:09`.
- A `.blocks` file saved by the official IDE (fixture copied from `XRPCode/lib/XRPExamples/gamepad_example.blocks`) parses.
- #159: `blocksPython(serializeBlocks("print(1)\n", "{}"))` → `"print(1)\n"`; plain Python → itself; bare JSON → `""`.

### tests/web/coding/vendor-xrpweb.test.ts

- Runs `vendor-xrpweb.mjs` against a fixture tarball (a minimal XRPWeb tree) with `--offline` and a pre-filled cache: the listed files are written, the alias imports are rewritten, each file starts with the vendored header, `SOURCE` lists them; a fixture missing an expected import pattern makes the script fail.
- `xrpwebAssetUrl`: `/plugins/a/b.js`, `plugins/a/b.js` → `<origin>/xrpweb/plugins/a/b.js`; `https://x/y` unchanged; after `setAssetOrigin("https://site.example")` → `https://site.example/xrpweb/plugins/a/b.js`.

### tests/web/coding/cross-origin-worker.test.ts (mocked `Worker`, `URL.createObjectURL`)

- Same origin → `Worker` called with the URL itself; other origin with `type: "module"` → a `blob:` URL whose text is `import "<url>";`, classic → `importScripts("<url>");`; the blob URL is not revoked (#110).

### tests/e2e/robot-page-code.spec.ts (Playwright, issue #87; no robot)

- Serves the built site (`web/build/client`, which contains `robot-page/v1/`) on `http://localhost:4173` with `serve-static.mjs`, which now also sends `Access-Control-Allow-Origin: *` for `/robot-page/*` and `/xrpweb/*` (as `vercel.json` does), and a **fake robot origin** `http://127.0.0.1:4174` (a second small server in the same script, `serve-fake-robot.mjs`) serving XRP local's bootstrap page (from `page.py`'s template with the bundle URL pointed at `http://localhost:4173/robot-page/v1/robot-page.js`), `GET /xrp/status`, and `WS /xrp/console` backed by Connection's `FakeRobot` (`kind: "wifi"`).
- Laptop viewport (1280 × 800; the diagnostic-marker check is a separate `test.fixme` until Bug #110 is fixed): opening `http://127.0.0.1:4174/` shows the Code tab; `#/code` lists the fake robot's files, opening `/main.py` shows Monaco with its text, editing and saving writes the file on the fake robot, and Run shows the program output in the console. The Pyright worker starts (a deliberate type error gets a diagnostic marker within 30 s). No request for a `/xrpweb/` or `/robot-page/` asset goes to the robot origin.
- Phone viewport (390 × 844, `isMobile`): no Code tab, and no request for a Monaco/Blockly chunk is made.

### Manual / hardware checks (issue #87)

- On a real robot over Wi-Fi from a laptop without the app: open the robot page, edit and save a 10 kB file, run it; note the save time in the issue (Wi-Fi WebSocket transfer speed).

### tests/web/coding/blockly-setup.test.ts (jsdom, real vendored files)

- `loadXrpBlockly()` registers every block type used in the gamepad example fixture; `blocklyToPython` on that workspace returns text that `parseBlocks` reads back, contains `XRPLib` imports, and never contains `from numbers import Number`.
- The toolbox category names are localized from the English locale (`i18n.language === "en"`).

### tests/web/coding/plugins.test.ts (FakeRobot from Connection, mocked `fetch`)

- `xrp-2350` adds `xrp_color_LED` to Control Board once (a second `check` returns `false`); `xrp-nano` adds `xrp_m_refl`; a `/lib/plugins/plugins.json` with one plugin adds the "3rd Party" category after Gamepad with that sub-category; no `plugins.json` → no change.
- `loadPluginScript` rewrites both bare imports (single and double quotes) and leaves other lines unchanged; the same URL is loaded once.

### tests/web/coding/drivers.test.ts (FakeRobot, mocked `fetch` of `public/xrpweb/drivers` fixtures)

- Installing a driver with one dependency writes the dependency's files and the driver's files under `/lib/`, skips an already installed dependency, and appends its `blocks` to `/lib/plugins/plugins.json` without duplicates; `installedDrivers` reads `/lib` with one `listDir`.

### tests/web/coding/file-ops.test.ts (FakeRobot)

- `RobotFileSource`: write/read/rename/remove round trip; removing a folder removes its children first; writing `/a/b/c.py` creates `/a` and `/a/b`.
- `walk` skips system paths unless `includeSystem`; `copyFile` refuses an existing target; `download` of a folder yields a zip with relative paths; name rules reject `a/b`, `""`, `.x` and add the extension.
- #159: `copyEntry` copies a folder tree and refuses copying a folder into itself; `moveEntry` moves a file into a folder, refuses an existing target, a folder into its own child and a system path; `freeCopyName` yields `a copy.py`, then `a copy 2.py`, and `lib copy` for a folder; `duplicate` and `paste` (copy keeps the source, cut removes it; cut onto an existing name is refused); `convertToPython` writes `/x.py` from `/x.blocks`' Python part and refuses an existing `.py` unless `overwrite`.

### tests/web/coding/backup.test.ts (FakeRobot)

- `backupToZip` then `restoreFromZip` into an empty FakeRobot reproduces every non-system file byte for byte; `xrpcode-backup.json` is present and not restored; system paths are excluded unless `includeSystem`.

### tests/web/coding/store.test.ts

- Tabs and console buffer persist across unmounting `CodingPanel`; the console ring keeps the last 5000 lines; font size is clamped to 8–40 and persisted; `renameTab` of a folder renames the tabs below it; `markdownPreview` persists.

### tests/web/coding/drafts.test.ts (fake-indexeddb)

- Save/load/delete; a draft whose base differs from the current file is reported as stale.

### tests/web/coding/run.test.ts

- `runFile` calls `session.run("/drive.py")` for the open `/drive.py` and never writes `/main.py` (#156; FakeRobot's `/main.py` is unchanged after runs of `/drive.py` and `/prog.blocks`).

### tests/web/coding/coding-panel.test.tsx (React Testing Library; `PythonEditor` and `BlocklyEditor` mocked with textareas)

- Browser mode: Save writes to the robot and clears the draft; Run saves **all** dirty tabs, calls `checkPower`, then `session.run` with the absolute path; `checkPower → "switch_off"` shows the power dialog and Cancel does not run; Stop calls `session.stop`; Run without an active runnable tab shows `no-editor-run`.
- App mode: Save writes locally and calls `upload` with the path; a conflict result opens the dialog; Run uploads all changed files before `run`.
- No session in app mode: Save works, Run is disabled.
- At 375 px width (mocked `matchMedia`) the editor is not rendered and the laptop message links to `/robot/<slug>/control`.
- Splitters: dragging the tree splitter by +100 px widens the tree by 100 px and stores the width; a stored width outside 160–600 is clamped; ArrowDown on the console splitter makes the console 16 px smaller (console splitter is above it).
- #159: there is no File or View menu button. The tree behaviors below are tested in `tests/web/coding/file-tree.test.tsx` (React Testing Library, `MemorySource`), because `coding-panel.test.tsx` mocks `FileTree`: right-clicking the empty tree area shows New File…, New Folder…, Paste, Drivers…, Back up to ZIP…; New File from that menu creates `name.py` / `name.blocks` and opens it; right-clicking a `.blocks` file shows Convert to Python, which writes the `.py` next to it and opens it; Copy then Paste on a folder creates `x copy.py`; Cut then Paste moves the file and renames its open tab; dragging a file row onto a folder row moves it; F2 on a focused row opens Rename; Ctrl+`=` raises the store's font size by 1; system entries have Rename/Delete disabled; `/start.py` shows the "runs at boot" badge; opening `README.md` shows the rendered preview (a `# Title` line renders an `<h1>`), and the toggle hides it.
- #156 (`ensureStartLauncher` mocked): called once per session after connect (not again on re-render, again for a new session), not called while read-only or while `session.running`; a result with a message shows the notice and **Got it** hides it; a rejected promise shows nothing.
- #161: a `keydown` Ctrl+S dispatched on `window` (focus outside Monaco) saves the open file and is `defaultPrevented`; the toolbar order is repo bar, …, Save, Run (Run is the last button). In `file-tree.test.tsx`: the lock and the start badge sit in identical `w-4` slots. In `repo-ui.test.tsx`: the link dialog has exactly one text field and `linkUrl` rebuilds `/tree/<branch>[/<root>]` links. In `launcher.test.ts`: `STARTER_FILE` is all comment lines and says it runs every time the robot turns on.
- #131: with `useLease` mocked as read-only, Run, Save and the tree's changing menu items are disabled, the Python editor is read-only, and no `session` method is called; switching to controller re-enables them and lists the tree once.

### tests/e2e/coding-editor.spec.ts (Playwright; `tests/e2e/playwright.config.ts`, run with `pnpm test:e2e`, no robot)

- Config: chromium only, 1280 × 800, `webServer` = `pnpm --filter ./web build && node tests/e2e/serve-static.mjs 4173` (`serve-static.mjs` serves `web/build/client` with the SPA fallback `__spa-fallback.html`, since `vite preview` does not serve deep links of the static build), `baseURL` `http://localhost:4173`.
- Mocked connection: `tests/e2e/fake-serial.ts` is bundled with esbuild and injected before the page loads; it installs a fake `navigator.serial` whose port talks to Connection's `FakeRobot` (`tests/core/connection/fake-robot.ts`). The test connects through the normal browser flow (Connect → Search USB) and dismisses Robot setup's update prompt with **Later** (the fake robot reports older library/firmware).
- Helpers (#159): the page is ready when the **Run** button shows; new files are created by right-clicking near the bottom of the tree (`role="tree"`) and choosing **New File…**.
- Without a robot, `/robot/xrp-00000/code` shows "Connect to see the robot's files."; at 390 px width the "Open Control" link is shown.
- Connected: creating a Python tab and typing `from XRPLib.differential_drive import DifferentialDrive` then `DifferentialDrive.` shows a Pyright completion list containing `get_default_differential_drive`; typing `x: int = "a"` shows a diagnostic. A Blockly tab renders the toolbox with the DriveTrain category (XRPWeb's name, "DriveTrain"); a new empty Blockly tab opens with workspace scale ≤ `startScale` (font 14 → `1`, read from `Blockly.getMainWorkspace().scale`), and the trashcan's visible width (the last `.blocklyTrash clipPath rect`, the lid, 47 px at native size) renders between 20 and 36 px (#125). (Proves the Monaco/Pyright and Blockly integration in our Vite build.)

### tests/core/workspace/state.test.ts

- Table test of `syncState` for every combination of local/robot/base presence and equality, including `undefined` robot → `unknown`.

### tests/app/workspace/workspace.test.ts (FakeRobot from Connection, temp folder)

- Initial pull copies all non-system robot files and none of the system paths (`/lib/XRPLib`, `/lib/ble`, `/lib/phew`, `/lib/xrpcode`, `/boot.py`).
- `scanRobot` hashes only files whose size equals the base size (asserted from the paths in `fake.commands` for the hash snippet).
- Local edit → `local_changed` → `upload()` writes it and the state becomes `synced`. Robot edit → `robot_changed` → `pull()`. Both edited → `conflict`; `upload()` refuses; `upload(undefined, true)` overwrites.
- Path validation rejects `../x`, `/etc/passwd`, `C:\\x`.
- With `syncRoot: "robot"`: files outside `robot/` are not listed or uploaded; `robot/main.py` is the robot's `/main.py`.
- Ignore rules: `README.md`, `AGENTS.md`, `.git/config`, `node_modules/x.js`, `src/__pycache__/a.pyc` and a `.xrpignore` pattern (`tests/`, `*.log`) are not listed, not in `status()` and not uploaded; a robot file `/notes.log` matching `*.log` is not pulled.
- `deleteOnRobot(["/old.py"])` removes a `robot_only` file on the robot; a `local_changed` path lands in `errors` and stays.
- `upload(paths, true)` / `pull(paths, true)` overwrite `conflict` files.
- `scanRobot` while a program runs throws `RobotBusyError`.
- Snippet output lines stay < 160 characters for paths up to 90 characters.
- A file written directly to disk produces one `changed` event within 2 s; writes under `.git/` produce none.
- No file is written inside the folder except by file operations and pulls (no `.xrpcode/`); the sync state is at `<data>/sync/<robotId>.json`.

### tests/app/workspace/ignore.test.ts

- Built-in rules and `.xrpignore` semantics: `build/` matches the folder `a/build` but not a file `build`; `/top.py` only at the top; `*.log` at any depth; `docs/**/*.png`; comments, blank lines and `!x` are skipped; a child of an ignored folder is ignored.

### tests/app/workspace/links.test.ts

- `normalizeSyncRoot`: `""`, `"."`, `"./"` → `.`; `"robot/"`, `"./robot"`, `"robot\\sub"` → `robot`, `robot/sub`; `/abs`, `../x`, `a/../b` → `invalid_sync_root`.
- `set` / `get` round trip through the file; `robotsFor` finds both robots linked to one folder.

### tests/app/workspace/manager.test.ts

- An unlinked robot gets `root/<slug>` (`isDefault: true`); after a rename the same folder is kept (registry by `robotId`). A default name already used by another robot's folder gets `-2`.
- `link(robotId, {folder})` on an existing folder: no file is read from or written to the robot (FakeRobot commands unchanged); the old sync state file is deleted; `info().path` is the new folder; a `linked` event is broadcast. Missing folder → `not_found`; with `create` it is created. Two robots linked to one folder: each `sharedWith` lists the other; uploading for one robot does not change the other's states (`unknown` until its own scan).

### tests/app/workspace/api.test.ts (`fastify.inject`)

- Every route returns the documented shape; a busy robot gives `409`, an unknown robot `404`, `../x` `400`; a WebSocket client receives a `changed` event after a file is written to disk; `POST /pick-folder` returns the injected picker's result and `501` without one; `POST /:id/link` returns `WorkspaceInfo`.

### tests/web/coding/repo.test.ts (#157; FakeRobot, mocked `fetch`)

- `sha1Hex` of `""` and `"abc"` match the FIPS vectors; `gitBlobSha("hello\n")` = `ce013625030ba8dba906f756967f9e9ca394464a`; works with `crypto.subtle` undefined.
- `parseRepoUrl`: `https://github.com/o/r`, `github.com/o/r.git`, `git@github.com:o/r.git`, `o/r`, `https://github.com/o/r/tree/dev/robot/src` (branch `dev`, root `robot/src`); `https://gitlab.com/o/r` and `o` → `null`.
- `github.ts`: 404 → `not_found`; 403 with `x-ratelimit-remaining: 0` → `rate_limited` with `resetAt`; `getBranchHead` is cached for 60 s and `fresh` bypasses it; a truncated tree → `too_large`.
- `checkRepo`: no `repo.json` → `custom`; matching head → `up_to_date`; different head → `update_available`; GitHub down → `error`; only `REPO_FILE` is read.
- `planSync` + `applySync` (tree: `robot/a.py`, `robot/lib/b.py`, `robot/main.py`, `README.md`; root `robot`): first sync writes `/a.py` and `/lib/b.py`, skips `/main.py` as system, ignores `README.md` (outside the root), creates `/lib`, writes `repo.json` last with the head and both blob SHAs; a user file `/mine.py` is untouched. Second sync with an unchanged head writes nothing. After the repo deletes `b.py`, `/lib/b.py` is removed; if the robot had edited `/lib/b.py`, it is kept. A robot-edited `/a.py` appears in `overwrites` when the repo changed `a.py`; when the repo did not change it (tree SHA = `link.files`), `planSync` does not read `/a.py` at all (spy on `readFile`) and does not write it (#163); an existing robot `/a.py` before the first sync appears in `overwrites` too. `.xrpignore` with `*.md` drops `robot/notes.md`.
- `linkRepo` uses the default branch from `getRepo` when none is given and rejects a non-GitHub link.

### tests/web/coding/repo-ui.test.tsx (#157; React Testing Library, `repo-sync` mocked)

- Custom robot: the toolbar shows **GitHub repo…**; linking opens the Sync dialog. Update available: the chip shows "Update available" and Sync opens the dialog with the counts; overwrites show the warning and the **Overwrite and sync** button; after applying, `onSynced` runs. Read-only: the buttons are disabled. App mode (#172): no Git pull button; **Open folder** calls `openFolder`; the chip menu's **Commit & push…** calls `gitPush`; a `git_identity` error shows the name/email form (saving calls `gitIdentity` then `gitPush` again) and a `git_auth` error shows **Sign in to GitHub** (calls `gitLogin`).

### tests/core/workspace/ignore-match.test.ts (#157)

- The built-in rules and `.xrpignore` cases of `tests/app/workspace/ignore.test.ts`, run against `createIgnoreMatcher` directly.

### tests/app/workspace/git.test.ts (#157; real `git` in temp folders, skipped when `git` is missing)

- `gitStatus` of a non-repo → `isRepo: false`; of a fresh clone of a local bare repo → branch, remote, `ahead 0 behind 0`; after a change → `dirty`. `gitCommitPush` commits only the sync directory and pushes to the bare repo (a file outside `syncDir` stays uncommitted); "nothing to commit" is not an error. A commit without a configured identity (temp `HOME`/`GIT_CONFIG_GLOBAL` with no user) → `412 git_identity`. A failing command → `502 git_failed` with stderr.

### tests/web/coding/sync-dialogs.test.tsx (mocked `workspaceClient`)

- `LinkFolderDialog`: Choose… fills the path from `pickFolder()`; Link calls `link(robotId, {path, syncRoot, create})` and `onLinked`; a `not_found` error is shown.
- `SyncDialog` with statuses of every state: lists the non-synced files grouped by state; with `first`, **Upload folder → robot** calls `upload(robotId, undefined, true)`; **Delete on robot** is enabled only for checked `robot_only` files and asks for confirmation before `deleteOnRobot`.
