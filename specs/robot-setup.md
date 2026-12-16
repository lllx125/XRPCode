# Robot setup

Keeps the robot's official software current and healthy: the board id, the XRPLib / MicroPython version check and update prompt, library install, restart, BOOTSEL entry, the firmware install wizard, the firmware loader for other official boards/projects, and the power-switch / low-battery checks before Run.

Official parity: XRPWeb's update prompt, library update, firmware install wizard, firmware loader, restart, BOOTSEL entry and the power checks. Code is ported from XRPWeb (`Open-STEM/XRPWeb`, GPL-3.0; files named below); the behavior below is what we keep. Split out of Connection (issue #26); it uses only the `RobotSession` interface.

## Relevant code

- `web/scripts/fetch-xrp-firmware.mjs` (build step: stages the latest official `Open-STEM/XRP_Firmware` release)
- `web/scripts/gen-firmware-manifests.mjs` (copied from XRPWeb `scripts/gen-firmware-manifests.mjs`)
- `web/src/robot-setup/firmware-loader.ts` (copied from XRPWeb `src/utils/firmware-loader.ts`, adapted to our asset base URL; exports XRPWeb's `firmwareLoaderUrl(pathRelativeToFirmwareRoot)` and `resolveInstall`; resolves `/firmware-loader/` URLs through Site's `siteAssetUrl` / `assetOrigin()` so it works on the robot-served page too, issue #109)
- `web/src/robot-setup/board.ts` (`boardIdFor`)
- `web/src/robot-setup/updates.ts` (version check, library install, restart, BOOTSEL)
- `web/src/robot-setup/power.ts` (battery / power-switch check)
- `web/src/robot-setup/RobotSetupCard.tsx` (versions and actions, shown in Connection's `ConnectionTab`)
- `web/src/robot-setup/UpdatePrompt.tsx`, `FirmwareWizard.tsx`, `FirmwareLoaderDialog.tsx`, `PowerDialogs.tsx` (ported from XRPWeb `components/dialogs/updatedlg.tsx`, `firmware-install-wizard.tsx`, `firmware-loaderdlg.tsx`, `power-switchdlg.tsx`, `battery-baddlg.tsx`)
- `app/src/robot-setup/bootsel.ts` (app mode: copy a UF2 to the BOOTSEL drive) and `app/src/robot-setup/api.ts` (`setupRoutes`)

Tests: `tests/web/robot-setup/*.test.ts(x)`, `tests/app/robot-setup/*.test.ts`.

## Imports

- `RobotSession`, `RobotInfo`, `SYSTEM_PATHS`, `RobotError` from Connection (`@xrpcode/core`).
- `useConnection()` (`mode`, `reconnect(robotId)`), `appRequest` from Connection (website).
- `backupToZip(source, slug, opts, onProgress)` and `RobotFileSource` from Coding Panel (firmware wizard's optional backup step).
- `useTranslation()` from Site (XRPWeb's dialog texts are in the vendored locales).
- App shell registers `setupRoutes({devMode})` with prefix `/api/setup`.

## Implementations

### Release content (build)

- `web/scripts/fetch-xrp-firmware.mjs` (run by Site's `prepare.mjs`) downloads the source tarball of the latest release of `Open-STEM/XRP_Firmware` (GitHub API `releases/latest`; tag recorded in `web/public/firmware-loader/RELEASE`; skipped when that tag is already staged, or with `--offline`), extracts its `boards/` folder into `web/public/firmware-loader/boards/` (not committed), and copies XRPWeb's `public/firmware-loader/index.json`, `wizard-assets.json` and `images/` once into `web/public/firmware-loader/` (committed). Then `gen-firmware-manifests.mjs` writes each `boards/XRPLib/<version>/files.json`. The layout is the official `boards/spec.md`. The same pipeline as XRPWeb's `deploy.yml`, so we always ship the newest official XRPLib and MicroPython.

### web/src/robot-setup/board.ts

- `type BoardId = "xrp-2350" | "xrp-beta" | "xrp-nano"`.
- `boardIdFor(info: RobotInfo): BoardId | null`: from `info.model` (`"RP2350"` → `xrp-2350`; `"Pico W"` / RP2040 XRP → `xrp-beta`; NanoXRP → `xrp-nano`), same rules as XRPWeb `getBoardId`. The single board rule for every module (Coding Panel plugins, Digital Twin connectors).

### web/src/robot-setup/updates.ts

- `latestVersions(boardId) -> Promise<{micropython: string; xrplib: string; projectDir: string}>`: reads the board's `micropython/project.json` and resolves it with `resolveInstall`.
- `isVersionNewer(a, b)`: XRPWeb's comparison (numeric, dot-separated; `2026.10.1 > 2.2.3`).
- `checkUpdates(session) -> Promise<{xrplib: {installed: string | null; latest: string; needed: boolean}; micropython: {installed: string; latest: string; needed: boolean}; boardId}>`: installed versions from `info()` (`xrplib` comes from `/lib/XRPLib/version.py`, the official location).
- `installLibrary(session, onProgress, reconnect?)` (`reconnect` is called after the reset; the wizard's `installEntries(session, entries, version, onProgress)` writes already-resolved entries without a restart): resolves the board's MicroPython project (`resolveInstall` → `libraryEntries`, `xrplibVersion`); deletes `/lib/XRPLib`, `/lib/ble`, `/lib/phew` (and `/lib/AgXRPLib`) when the manifest writes into them, exactly as XRPWeb `updateLibraryFromFirmwareManifest`; creates the destination folders; writes every `[dest, url]` entry with `session.writeFile`, except an entry whose destination is `/main.py` (XRP local owns `/main.py`, the start-file launcher, issue #156) (fetching `url` from the website); writes `/lib/XRPLib/version.py` = `__version__ = '<version>'`; then `restart`. Never touches `/lib/xrpcode`, `/boot.py`, `/main.py` or user files. Over Bluetooth it works but warns that it is slow (XRPWeb allows it too).
- `restart(session, reconnect: () => Promise<void>)`: `session.exec("import machine; machine.reset()")` without waiting for output (the transport closes), then `reconnect()` (Connection's `useConnection().reconnect(robotId)`). Used by `installLibrary`, the update prompt, the Restart button and XRP local's Wi-Fi setup dialog.
- `enterBootsel(session)`: `exec("import machine; machine.bootloader()")` without waiting; the transport closes with `reset`.

### web/src/robot-setup/power.ts

- `checkPower(session) -> Promise<"ok" | "switch_off" | "battery_low">`, called by the Coding Panel before every Run: `exec` of `from machine import ADC, Pin` / `print(ADC(Pin("BOARD_VIN_MEASURE")).read_u16())` (pin `28` on firmware without the board name), volts = `raw / (65536 / 14)`. `< 0.45 V` and not NanoXRP → `switch_off`; over Bluetooth, `< 5.0 V` (NanoXRP `< 3.6 V`) → `battery_low`; else `ok`. Verified on the robot (2026-11-20): the named pin exists on the RP2350 firmware and reads 24533 → 5.24 V.
- `<PowerDialogs state="switch_off" | "battery_low" onResult={(runAnyway: boolean) => void} />` (controlled; the Coding Panel renders it while a non-ok `checkPower` result awaits the user) shows XRPWeb's power-switch picture or low-battery warning with **Run anyway** / **Cancel**.

### Components

- `<RobotSetupCard session robotId>`: installed and latest XRPLib and MicroPython versions with **Update library** / **Update firmware** buttons, **Restart robot**, and **Firmware loader** (opens `<FirmwareLoaderDialog>` for any official board/project, e.g. WPILib or AgXRP firmware, as in XRPWeb).
- `<UpdatePrompt>`: mounted by Site's robot shell and the robot-page bundle; does **not** check updates automatically on connect (no software update notification pops up when opening a robot, #132). Only `openUpdatePrompt(robotId, reason?: "xpp")` (exported from `UpdatePrompt.tsx`, a module-level event the mounted prompt listens to) opens it on demand: the Control Panel's `ControlBridge` calls it with `"xpp"` when the robot's XRPLib has no XPP (< 2.2.1), which adds the line "This robot's XRPLib is too old for the Control Panel". If anything is `needed`, the dialog (XRPWeb `updatedlg.tsx` texts) offers **Update now** / **Later**; MicroPython updates need USB ("updateAvailableNeedUsb" text otherwise).
- `<FirmwareWizard boardId uf2Url libraryEntries xrplibVersion>`: port of XRPWeb's wizard: (0) when connected, offer "Back up files first" (XRPWeb `firmware-backup-promptdlg`; calls Coding Panel's `backupToZip` with a `RobotFileSource`), (1) power off, (2) enter BOOTSEL (or `enterBootsel` when connected), (3) choose the robot drive with `showDirectoryPicker` and write `firmware.uf2`, (4) reconnect over USB, (5) `installLibrary`. **App mode**: step 3 calls `POST /api/setup/firmware {uf2Url}` instead (no picker). Browsers without `showDirectoryPicker` (Firefox, Safari, phones) show a download link and "copy the file onto the RP2350 drive" instructions.
- `<FirmwareLoaderDialog>`: XRPWeb's board → project selector over `index.json` / `boards/<board>.json`, ending in `<FirmwareWizard>`.

### app/src/robot-setup/bootsel.ts and api.ts

- `findBootselDrive(timeoutMs = 30000): Promise<string | null>`: polls every 1 s for a mounted volume containing `INFO_UF2.TXT` with label `RP2350` or `RPI-RP2` (Windows: drive letters `D:`–`Z:`; macOS: `/Volumes/*`).
- `copyUf2(url: string, opts?: {devMode?: boolean, ...}): Promise<void>`: downloads from the website (only URLs under `FIRMWARE_URL_PREFIX = https://xrpcode.cornellcuprobotics.com/firmware-loader/`; with `devMode` also under `<origin>/firmware-loader/` for each of the App shell's `DEV_ORIGINS`, so the loader works against `pnpm dev` / `vite preview` (issue #44)), writes `firmware.uf2` to the drive. `firmwareUrlAllowed(url, devMode): boolean` is that check.
- `setupRoutes(opts: {devMode: () => boolean}): FastifyPluginAsync` (`devMode` is read on every request, so turning dev mode on in the settings needs no restart): `POST /firmware` body `{uf2Url}` → `204` after the copy; `404 {code: "no_bootsel_drive"}` when no drive appears.

## Tests

### tests/web/robot-setup/setup.test.ts (FakeRobot from Connection)

- `boardIdFor` for the three official model strings; `isVersionNewer` cases (`2026.10.1` vs `2.2.3`, `2.1.4` vs `2.1.4`).
- With a fixture `boards/` tree (two XRPLib releases, one board): `checkUpdates` reports `needed` correctly; `installLibrary` deletes only the manifest's library folders, writes every entry and `version.py`, leaves `/lib/xrpcode/config.json` and a user file untouched, skips a manifest entry for `/main.py` (#156), then calls `reconnect` after the reset.
- `checkPower` maps raw ADC values to `ok` / `switch_off` / `battery_low` per transport.
- `fetch-xrp-firmware.mjs` with a mocked GitHub API writes `boards/` and `RELEASE`, and skips the download when `RELEASE` already has the tag; `gen-firmware-manifests.mjs` output matches XRPWeb's for the same tree.

### tests/web/robot-setup/dialogs.test.tsx

- `UpdatePrompt` does not open automatically on connect (no popup when opening a robot), opens when `openUpdatePrompt` is called and an update is needed, and shows the "need USB" text for a MicroPython update over Bluetooth. `PowerDialogs` Cancel calls `onResult(false)`, Run anyway `onResult(true)`. The wizard in app mode calls `POST /api/setup/firmware` instead of the directory picker.

### tests/app/robot-setup/bootsel.test.ts

- `findBootselDrive` finds a temp folder with `INFO_UF2.TXT` (mocked volume list); `copyUf2` writes `firmware.uf2` (mocked `fetch`) and refuses a URL outside the firmware-loader path; `http://localhost:5173/firmware-loader/x.uf2` is refused without `devMode` and allowed with it; `http://localhost:5173/other/x.uf2` is refused either way.
