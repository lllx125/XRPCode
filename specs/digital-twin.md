# Digital Twin

The `/(slug)/twin` subpage (top-bar label "Robot"): a 3D model of the robot, centered, that the user rotates and zooms with the mouse or touch. Here the user documents and customizes the robot:

- Click a connector or pin and add a note (what is connected, a docs link).
- Add motors (predefined **XRP motor** and **N20**) and connect each to a motor port on the board.
- Import one custom 3D model of the robot (replaces the standard chassis).
- See the robot's status: Wi-Fi, connection (transport, port), firmware and library versions.

A rendered snapshot of the twin is the robot's picture on the home-page robot cards.

Decisions: the user provides the standard XRP 3D model (2026-11-20; tracked as a `Needs Your Action` issue). Minimal robot rule (`specs/xrp-local.md`): the robot only stores a small `/lib/xrpcode/twin.json` (notes and motors, ≤ 8 KB); custom models and thumbnails stay in the local app or the browser, keyed by robot id. Status comes from data Connection already has; the twin never polls the robot.

## Relevant code

Website (`web/src/twin/`):

- `web/src/twin/DigitalTwin.tsx` (page component)
- `web/src/twin/twin-file.ts` (`TwinFile` type, parse/validate, defaults)
- `web/src/twin/twin-sync.ts` (`useTwin(robot)`: load/save `twin.json`, offline cache)
- `web/src/twin/board-map.ts` (types for the board connector map; loads the asset)
- `web/src/twin/Scene.tsx` (React Three Fiber canvas, camera, lights, OrbitControls)
- `web/src/twin/RobotModel.tsx` (standard model or custom model + board)
- `web/src/twin/Connectors.tsx` (clickable connector markers)
- `web/src/twin/ConnectorPopover.tsx` (note editor)
- `web/src/twin/Motors.tsx` (motor models, placement gizmo, wires)
- `web/src/twin/AddMotorDialog.tsx`
- `web/src/twin/ImportModelDialog.tsx`
- `web/src/twin/model-import.worker.ts` (convert and optimize in a Web Worker)
- `web/src/twin/model-store.ts` (custom model and thumbnail storage: app or IndexedDB)
- `web/src/twin/thumbnail.ts` (render the thumbnail)
- `web/src/twin/StatusPanel.tsx` (robot status overlay)
- `web/src/twin/ThumbnailProvider.tsx` (supplies thumbnails to Connection's robot cards)
- Assets (provided by the user): `web/public/models/xrp/xrp.glb`, `web/public/models/xrp/board-map.json`, `web/public/models/motors/xrp-motor.glb`, `web/public/models/motors/n20.glb`

Local app (`app/xrpcode_app/twin/`):

- `app/xrpcode_app/twin/store.py` (`TwinStore`: models and thumbnails on disk)
- `app/xrpcode_app/twin/api.py` (`build_router`)

Tests: `tests/web/twin/*.test.ts(x)`, `tests/app/twin/test_*.py`.

## Imports

- `RobotSession` (`readFile`, `writeFile`, `running`, `info`), `RobotSummary`, `RobotInfo`, `useConnection()` (`mode`), `fetchRobotStatus` from Connection.
- `ThumbnailContext` from Connection (`web/src/connection/react.tsx`): the context Connection's `RobotCard` reads to show a picture (see "Changes requested in other modules").
- `CurrentRobot`, `useTheme()` from Site.
- `paths.data_dir()` from App shell.
- External: `three`, `@react-three/fiber`, `@react-three/drei` (`OrbitControls`, `TransformControls`, `Html`, `useGLTF`), three's `GLTFLoader`, `GLTFExporter`, `ThreeMFLoader`, `STLLoader`, `OBJLoader`, `@gltf-transform/core` + `functions` + `extensions`, `meshoptimizer`.

## Implementations

### Assets (provided by the user)

- `xrp.glb`: the standard XRP (chassis, wheels, controller board), meters, +Y up, the robot facing +Z, origin at the center of the wheel axle on the ground. The controller board is a separate node named `board` (it is reused on top of custom models).
- `board-map.json`: connector positions on the board, in the `board` node's local coordinates:
  ```json
  {"version": 1, "boards": {
    "nonbeta": {"connectors": [
      {"id": "motor_l", "label": "Motor L", "kind": "motor", "motorIndex": 1, "pins": ["MOTOR_L_IN_1", "MOTOR_L_IN_2", "MOTOR_L_ENCODER_A", "MOTOR_L_ENCODER_B"], "position": [0.0, 0.0, 0.0], "normal": [0, 1, 0]}
    ]},
    "beta": {"connectors": []}
  }}
  ```
  - `kind`: `"motor" | "servo" | "rangefinder" | "line" | "qwiic" | "io" | "power" | "button" | "led"`. `pins` are `machine.Pin` names as used by XRPLib (`MOTOR_L_IN_1`, `SERVO_1`, `RANGE_TRIGGER`, `RANGE_ECHO`, `LINE_L`, `LINE_R`, `BOARD_USER_BUTTON`, `LED`, …). Motor connectors carry `motorIndex` (1 = left, 2 = right, 3, 4, as `EncodedMotor.get_default_encoded_motor(index)`).
  - Expected connectors (SparkFun XRP Controller, `nonbeta`): `motor_l`, `motor_r`, `motor_3`, `motor_4`, `servo_1` … `servo_4`, `rangefinder`, `line`, `qwiic`, the extra I/O header pins, `button`, `led`, `power`. The beta board (`beta`) has servos 1–2 only. Positions are filled in when the model is delivered.
- `xrp-motor.glb`, `n20.glb`: one motor each, origin at the shaft base, shaft along +X, with an empty node `connector` where the wire starts.
- Until the assets exist, `RobotModel` shows a placeholder (a box for the chassis, a thin box `board`, two cylinders as wheels) and `board-map.json` with connectors on a grid on the placeholder board, so the module can be built and tested.

### web/src/twin/twin-file.ts

`/lib/xrpcode/twin.json` on the robot (≤ 8 KB, compact JSON):

```json
{"version": 1,
 "notes": {"servo_1": {"text": "Claw servo", "link": "/docs/hardware/servos"}},
 "motors": [{"id": "m1", "type": "n20", "port": "motor_3", "label": "Lift", "position": [0.05, 0.08, 0.02], "rotation": [0, 1.57, 0]}],
 "model": {"sha256": "<hex>", "name": "my-xrp.glb", "bytes": 734000,
           "transform": {"scale": 0.001, "rotation": [0, 0, 0], "position": [0, 0, 0]},
           "board": {"position": [0, 0.06, 0], "rotation": [0, 0, 0]}},
 "updated": 1763680000}
```

- `interface TwinFile` matching the JSON. `model` is `null` for the standard model. Rotations are Euler XYZ radians; positions meters.
- `notes[connectorId]`: `text` ≤ 500 characters; `link` optional: an `https://` URL or a site path starting with `/docs/`.
- `motors`: at most 4; `type: "xrp-motor" | "n20"`; `port` a connector id of kind `motor` or `null` (not connected); two motors may not share a port.
- `parseTwin(text): TwinFile` (invalid or missing → `emptyTwin()`; unknown fields are dropped); `serializeTwin(t): string` (compact; throws `TwinTooLargeError` above 8 KB, which the UI reports as "Too many notes").
- `emptyTwin(): TwinFile`.

### web/src/twin/twin-sync.ts

- `useTwin(robot: CurrentRobot): { twin: TwinFile; update(fn: (t) => TwinFile): void; saved: "saved" | "pending" | "saving" | "error"; source: "robot" | "cache" }`.
  - Load: from the cache `localStorage["xrpcode.twin." + robotId]` immediately; then, if connected and not running, **one** `readFile("/lib/xrpcode/twin.json")`. The newer of the two (`updated`) wins; if the cache is newer, it is written back.
  - Save: `update` applies the change, sets `updated = now`, writes the cache at once, and writes the robot file debounced 2 s (only when connected and not running; otherwise `pending`, retried when the session becomes idle). The write goes through `writeFile`, which is atomic.
  - Never reads the file again while the page stays open (no polling).

### web/src/twin/board-map.ts

- `loadBoardMap(): Promise<BoardMap>` (fetches `/models/xrp/board-map.json` once, cached).
- `connectorsFor(map, kind: "beta" | "nonbeta"): Connector[]`; the board kind comes from Coding Panel's rule (`boardKind(info)`, duplicated here as a one-line check of `info.model` to avoid importing Coding Panel).

### web/src/twin/DigitalTwin.tsx

- `<DigitalTwin robot: CurrentRobot>`: full-area `<Scene>` with overlays:
  - Top-left: `<StatusPanel>`.
  - Top-right toolbar: **Add motor**, **Import model** / **Use standard model**, **Reset view**, **Save picture** (re-renders the thumbnail), save state ("Saved to robot", "Will save when connected", error).
  - The selected connector's `<ConnectorPopover>`; a list of notes in a side drawer ("Notes") for keyboard and screen-reader users.
- Without a robot id (never connected): shows the standard model, read-only, with "Connect once to customize this robot".

### web/src/twin/Scene.tsx

- `<Canvas>` (React Three Fiber) with `frameloop="demand"` (renders only on interaction or change, to save laptop/phone power), `dpr={[1, 2]}`, a hemisphere light + one directional light, a ground grid, background from the theme.
- `OrbitControls`: left drag rotates, wheel/pinch zooms, right drag / two-finger drag pans; target at the model center; zoom limits 0.15–2 m; **Reset view** restores the default camera (front-left, 35° above).

### web/src/twin/RobotModel.tsx

- Standard: `useGLTF("/models/xrp/xrp.glb")`.
- Custom (`twin.model` set and the model found in `model-store`): renders the custom GLB with `model.transform`, plus the `board` node of `xrp.glb` placed at `model.board` (a `TransformControls` gizmo when "Place board" is active), so connectors and notes still work on a custom chassis.
- Custom model set but not found on this computer (it was imported elsewhere): standard model plus a banner "This robot's custom model (my-xrp.glb) is on another computer. Import it here to see it."

### web/src/twin/Connectors.tsx and ConnectorPopover.tsx

- One small marker per connector (sphere, 4 mm, along `normal`), colored by kind; markers with a note have a dot. Hover → label tooltip; click → select.
- `<ConnectorPopover connector note onSave onDelete>` (rendered with drei `<Html>` next to the marker): label, kind, pin names, the motor connected to it (if any), a note textarea (500 characters), a link field (validated as above; site links open in the same tab, URLs in a new tab), and for `motor`/`servo` connectors a code hint, e.g. `EncodedMotor.get_default_encoded_motor(3)` / `Servo.get_default_servo(1)`.

### web/src/twin/Motors.tsx and AddMotorDialog.tsx

- `<AddMotorDialog>`: type (XRP motor / N20), label, port (free motor connectors; "not connected" allowed). Adds the motor at a default position beside its port.
- Each motor is drawn from its GLB; selecting it shows a `TransformControls` gizmo (translate/rotate, toggled) to place it on the model; changes are saved on release.
- A wire (tube along a quadratic curve) connects the motor's `connector` node to the port's connector position.
- Motor menu: change port, rename, delete.

### web/src/twin/ImportModelDialog.tsx and model-import.worker.ts

- Accepts one file: `.glb`, `.gltf` (single file with embedded buffers), `.3mf`, `.stl`, `.obj` (no `.mtl`); max input 50 MB.
- Worker steps:
  1. Load with the matching three.js loader.
  2. Convert to a glTF document (`GLTFExporter`, binary) and open it with glTF Transform.
  3. `dedup()`, `weld()`, `prune()`, `simplify({simplifier: MeshoptSimplifier, ratio, error: 0.001})` only when the triangle count is above 150 000 (target 150 000), `quantize()`, `meshopt()` compression (`EXT_meshopt_compression`). Materials and node hierarchy are kept (moving parts stay separate nodes).
  4. Return the GLB bytes, triangle counts before/after, and the bounding box.
  - Progress messages per step; errors are returned as text.
- Dialog: after conversion, shows a preview, the size before/after and the triangle count, and alignment controls: units (mm / cm / m / inch → `scale`), "Up axis" (Y or Z → rotation), rotate 90° around Y, "Sit on ground" (auto offset so the bounding box rests on y = 0). **Save** stores the GLB in `model-store` under its SHA-256, sets `twin.model`, and asks to place the board.
- Output above 20 MB is refused ("Simplify the model further in your CAD export").
- One custom model per robot: importing again replaces it (the old file is deleted from the store).

### web/src/twin/model-store.ts

- `interface ModelStore { getModel(robotId): Promise<{sha256: string; bytes: Uint8Array} | null>; putModel(robotId, sha256, bytes): Promise<void>; deleteModel(robotId): Promise<void>; getThumbnail(robotId): Promise<Blob | null>; putThumbnail(robotId, blob): Promise<void>; listThumbnails(): Promise<Record<string, string>> }` (`listThumbnails` returns object URLs, or app URLs).
- `AppModelStore`: uses the app's `/api/twin` (app mode; models are then shared by all browsers on this computer).
- `IdbModelStore`: IndexedDB database `xrpcode`, stores `twinModels` and `twinThumbnails` (browser mode). Calls `navigator.storage.persist()` once on first save.
- `modelStoreFor(mode)`.

### web/src/twin/thumbnail.ts

- `renderThumbnail(gl, scene, camera): Promise<Blob>`: renders 320 × 240 from the default camera on a transparent background to an offscreen render target, encodes WebP (quality 0.8; PNG if WebP encoding is unsupported).
- Rendered automatically after the model finishes loading the first time for a robot, and after model/motor changes (debounced 3 s); stored with `putThumbnail`.

### web/src/twin/ThumbnailProvider.tsx

- `<TwinThumbnailProvider>`: provides Connection's `ThumbnailContext` with `(robotId) => string | null`, backed by `modelStore.listThumbnails()` (loaded once, refreshed when a thumbnail is saved). Mounted by Site in the root layout inside `ConnectionProvider`.

### web/src/twin/StatusPanel.tsx

Uses only data Connection already holds: `robot.summary` and the cached `session.info()` (no extra commands).

- Connection: state, current transport, and its `detail` (USB port name, Bluetooth device name, or IP); other transports that are available.
- Wi-Fi: configured (yes/no), SSID, connected, IP from `info().wifi`; if connected over Wi-Fi, RSSI from the last `/xrp/status` reply Connection received (`summary.transports.wifi.detail` is the IP; the panel calls `fetchRobotStatus(ip)` **once** when it opens, and on a **Refresh** click).
- Robot: name, short id, model, firmware, XRPLib version, XRP local service version (with "update available" when it differs from `SERVICE_VERSION`), running.
- Collapsible; on phones collapsed by default.

### app/xrpcode_app/twin/store.py

- `class TwinStore(root: Path)`: per robot id a folder `root/<robot_id>/` with `model.glb`, `model.sha256`, `thumbnail.webp` (or `.png`).
  - `get_model(robot_id) -> tuple[str, bytes] | None`, `put_model(robot_id, sha256, data)` (verifies the SHA-256, ≤ 20 MB, atomic), `delete_model(robot_id)`, `get_thumbnail(robot_id) -> tuple[bytes, str] | None` (bytes, media type), `put_thumbnail(robot_id, data, media_type)` (≤ 200 KB), `list_thumbnails() -> list[str]` (robot ids).
  - Robot ids are validated as 16 hex characters (no path traversal).

### app/xrpcode_app/twin/api.py

- `build_router(store: TwinStore) -> APIRouter`, mounted at `/api/twin`:
  - `GET /{robot_id}/model` → GLB bytes with header `X-Model-Sha256`, or `404`; `PUT /{robot_id}/model?sha256=` (raw body) → `204`; `DELETE /{robot_id}/model` → `204`.
  - `GET /{robot_id}/thumbnail` → image (`Cache-Control: no-cache`, `ETag`); `PUT /{robot_id}/thumbnail` (raw body, `Content-Type` image/webp or image/png) → `204`.
  - `GET /thumbnails` → `{"<robot_id>": "/api/twin/<robot_id>/thumbnail?v=<etag>"}`.

### Interfaces this module relies on in other modules (already in their specs)

- Connection: `ThumbnailContext` (`React.createContext<(robotId: string) => string | null>(() => null)`) in `react.tsx`; `RobotCard` shows the image when it returns a URL.
- Site: mounts `<TwinThumbnailProvider>` in the root layout inside `ConnectionProvider`.

## Tests

### tests/web/twin/twin-file.test.ts

- The example file round-trips; invalid JSON → `emptyTwin()`; notes over 500 characters, bad links (`javascript:`), five motors, two motors on one port, and a non-motor port for a motor are rejected; a file over 8 KB throws `TwinTooLargeError`.

### tests/web/twin/twin-sync.test.ts (mock session, fake timers)

- Exactly one `readFile` on load; the newer of cache and robot wins (and a newer cache is written back); updates write the cache immediately and the robot once after 2 s for a burst of changes; while running, saves stay `pending` and are written when the session becomes idle.

### tests/web/twin/model-import.test.ts (Node worker harness)

- A small STL and a 3MF fixture convert to a valid GLB (re-loaded with `GLTFLoader`) that uses `EXT_meshopt_compression`; a 200 000-triangle generated mesh is simplified to ≤ 150 000 triangles; node count is preserved for a two-node fixture; an unsupported extension is refused.

### tests/web/twin/model-store.test.ts (fake-indexeddb, mocked fetch)

- `IdbModelStore` put/get/delete for models and thumbnails; `AppModelStore` sends the SHA-256 and maps `404` to `null`.

### tests/web/twin/digital-twin.test.tsx (React Three Fiber test renderer)

- Connectors from a test board map are rendered and clicking one opens the popover; saving a note calls `update`; Add motor lists only free motor ports; a twin with a model missing from the store shows the "on another computer" banner; `StatusPanel` shows SSID and IP from `info()` and calls `fetchRobotStatus` only once.

### tests/app/twin/test_store.py and test_api.py

- Put/get round trip; a wrong SHA-256 → error; > 20 MB → error; a robot id like `../x` → `400`; `/thumbnails` lists stored thumbnails with versioned URLs.
