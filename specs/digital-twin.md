# Digital Twin

The `/(slug)/twin` subpage (top-bar label "Robot"): a 3D model of the robot, centered, that the user rotates and zooms with the mouse or touch. Here the user documents and customizes the robot:

- Click a connector or pin and add a note (what is connected, a docs link).
- Add motors (predefined **XRP motor** and **N20**) and connect each to a motor port on the board.
- Import one custom 3D model of the robot (replaces the standard chassis).
- See the robot's status: Wi-Fi, connection (transport, port), firmware and library versions.

A rendered snapshot of the twin is the robot's picture on the home-page robot cards.

Decisions: the standard XRP model is built from open-source CAD (2026-11-20, issue #27): the SparkFun XRP Controller board (`sparkfun/SparkFun_XRP_Controller`, CC BY-SA 4.0) and the Open-STEM printed parts (`Open-STEM/V1.0-XRP-3D-Printing-Files`, no license file yet), both git submodules under `assets-src/`. Motor models are built from `assets-src/motors/Motor.3mf` and `assets-src/motors/N20 Motor.3mf` (committed CAD exports). A build script turns them into the files in `web/public/models/`, which are committed, so normal development and Vercel builds never need the submodules. Minimal robot rule (`specs/xrp-local.md`): the robot only stores a small `/lib/xrpcode/twin.json` (notes and motors, ≤ 8 KB); custom models and thumbnails stay in the browser's IndexedDB, keyed by robot id (decision 2026-11-20, issue #26: also in app mode, so there is one store and no app API; a model imported in one browser must be imported again in another). Status comes from data Connection already has; the twin never polls the robot.

## Relevant code

Website (`web/src/twin/`):

- `web/src/twin/DigitalTwin.tsx` (page component)
- `core/src/twin/twin-file.ts` (`TwinFile` type, parse/validate, defaults; in core because the app's agent edits the file, #188); `web/src/twin/twin-file.ts` re-exports it
- `core/src/twin/twin-changes.ts` (`newMotor`, `applyTwinChanges`: edits by the agent, #188)
- `web/src/twin/reload.ts` (`requestTwinReload`, `onTwinReload`, #188)
- `web/src/twin/twin-sync.ts` (`useTwin(robot)`: load/save `twin.json`, offline cache)
- `web/src/twin/board-map.ts` (types for the board connector map; loads the asset)
- `web/src/twin/Scene.tsx` (React Three Fiber canvas, camera, lights, OrbitControls)
- `web/src/twin/RobotModel.tsx` (standard model or custom model + board)
- `web/src/twin/Connectors.tsx` (clickable connector markers)
- `web/src/twin/ConnectorPopover.tsx` (note editor)
- `web/src/twin/Motors.tsx` (motor models, placement gizmo, wires)
- `web/src/twin/NoteCards.tsx` (notes shown as floating cards wired to their ports)
- `web/src/twin/AddMotorMenu.tsx` (motor picker with the two motor pictures)
- `web/src/twin/MotorContextMenu.tsx` (right-click menu of a motor)
- `web/src/twin/ImportModelDialog.tsx`
- `web/src/twin/model-import.worker.ts` (convert and optimize in a Web Worker)
- `web/src/twin/model-store.ts` (thumbnail storage and the local cache of custom models in IndexedDB)
- `web/src/twin/robot-model-file.ts` (the custom model file on the robot: budget, upload, download; `useRobotModel`) (#141)
- `web/src/twin/thumbnail.ts` (render the thumbnail)
- `web/src/twin/StatusPanel.tsx` (robot status overlay)
- `web/src/twin/ThumbnailProvider.tsx` (supplies thumbnails to Connection's robot cards)
- Assets (generated, committed): `web/public/models/xrp/xrp.glb`, `web/public/models/xrp/board-map.json`, `web/public/models/motors/xrp-motor.glb`, `web/public/models/motors/n20.glb`, `web/public/models/CREDITS.md`
- `web/scripts/build-twin-assets.mjs` (builds the assets above from the submodules; run by hand, not part of `pnpm build`)
- `web/scripts/twin-assets/assembly.json` (part list, transforms, colors, licenses)
- `web/scripts/twin-assets/connectors.json` (board connector table: reference designator → id, label, kind)
- `web/scripts/twin-assets/threemf.mjs` (3MF → indexed mesh)
- `web/scripts/twin-assets/kicad.mjs` (reads footprint pad nets from the `.kicad_pcb`)
- `web/scripts/twin-assets/proxies.mjs` (generated shapes: motors, and stand-ins for parts whose license is unknown)
- Sources (git submodules, `update = none`; the SparkFun one is shallow): `assets-src/SparkFun_XRP_Controller`, `assets-src/XRP-3D-Printing-Files`; motor CAD exports: `assets-src/motors/Motor.3mf`, `assets-src/motors/N20 Motor.3mf`.

No local app code (the agent's `twin_update` tool is in `specs/agent.md`).

Tests: `tests/web/twin/*.test.ts(x)`, `tests/core/twin/*.test.ts`.

## Imports

- `RobotSession` (`readFile`, `writeFile`, `running`, `info`), `RobotSummary`, `RobotInfo`, `fetchRobotStatus` from Connection (`@xrpcode/core`).
- `boardIdFor(info)`, `BoardId` from Robot setup (`web/src/robot-setup/board.ts`).
- `SERVICE_VERSION` from XRP local (`web/src/xrp-local/install.ts`).
- `ThumbnailContext` from Connection (`web/src/connection/react.tsx`): the context Connection's `RobotCard` reads to show a picture (see "Changes requested in other modules").
- `CurrentRobot`, `useTheme()` from Site.
- External: `three`, `@react-three/fiber`, `@react-three/drei` (`OrbitControls`, `TransformControls`, `Html`, `useGLTF`), three's `GLTFLoader`, `GLTFExporter`, `ThreeMFLoader`, `STLLoader`, `OBJLoader`, `@gltf-transform/core` + `functions` + `extensions`, `meshoptimizer`. Build script only (dev dependencies): `fflate` (unzip 3MF), `fast-xml-parser`, `@gltf-transform/core` `NodeIO`, `playwright` (for `--preview`).

## Implementations

### Assets (generated by web/scripts/build-twin-assets.mjs, committed)

- `xrp.glb`: the standard XRP (chassis frame and controller board; the wheels and battery cover are not part of the model), meters, +Y up, the robot facing +Z, origin at the center of the wheel axle on the ground. The controller board is a separate node named `board` (it is reused on top of custom models); its children keep the KiCad reference designators as node names (`J16`, `SW4`, …). Compressed with `EXT_meshopt_compression` (drei's `useGLTF` decodes it by default). Budget: ≤ 150 000 triangles and ≤ 3 MB.
- `board-map.json`: connector positions on the board, in the `board` node's local coordinates (that is, the coordinates of SparkFun's board GLB):
  ```json
  {"version": 1, "source": "SparkFun_XRP_Controller.kicad_pcb v20", "boards": {
    "xrp-2350": {"connectors": [
      {"id": "motor_l", "ref": "J16", "label": "Motor L", "kind": "motor", "motorIndex": 1,
       "pins": ["GPIO30/ENCODER_LA", "GPIO31/ENCODER_LB", "MOTOR_L_OUT+", "MOTOR_L_OUT-"],
       "position": [-0.0292, 0.0062, -0.0143], "normal": [0, 1, 0]}
    ]},
    "xrp-beta": {"connectors": []}
  }}
  ```
  - `kind`: `"motor" | "servo" | "rangefinder" | "line" | "qwiic" | "io" | "power" | "button" | "led"`. Motor connectors carry `motorIndex` (1 = left, 2 = right, 3, 4, as `EncodedMotor.get_default_encoded_motor(index)`); servo connectors carry `servoIndex` (1–4, as `Servo.get_default_servo(index)`).
  - `pins`: display only, taken from the PCB nets of the connector's pads (see step 4 below).
  - Single header pins (issue #90): a `connectors.json` entry with `"perPin": true` becomes one connector **per pad**, with `id` = `<entry id>_<pad number>` (`exp_j4_1`), `label` = the pad's net in display form (`displayNet`: `{slash}` → `/`, a leading `GPIOn/` → `GPIOn · ` (other slashes stay: `MOTOR_R/4_VREF`), `~{X}` → `X` plus a trailing ` (active low)`; an empty net → `Not connected`; `GPIO36 · USER_BUTTON`), `pin` = the pad number (string), `group` = the entry's `label` (`Expansion header J4`), `pins` = `[net]` (raw), and the entry's `kind`. Records without `perPin` have neither `pin` nor `group`.
  - Keys are Robot setup's board ids. Only the current controller (`xrp-2350`) has a model. The beta board (`xrp-beta`) is shown with the same model and the subset of connectors it has (an approximation; noted in `CREDITS.md`). `xrp-nano` has no entry.
- `xrp-motor.png`, `n20.png` (in `motors/`): 256 × 192 pictures of each motor on a transparent background for the Add motor menu, rendered by `build-twin-assets.mjs --pictures` (needs Playwright's Chromium, so it is not part of the tested build).
- `xrp-motor.glb`, `n20.glb`: one motor each, origin at the shaft base, shaft along +X, with an empty node `connector` where the wire starts (`assembly.json` `connector_mm`; for `xrp-motor` the center of the connector housing's rectangular −X end face, `[-27, 57.5, 0]` mm, issue #101). Built from `assets-src/motors/Motor.3mf` and `assets-src/motors/N20 Motor.3mf` (preserving their 3MF `<m:colorgroup>` materials).
- `CREDITS.md`: attribution for every source file used (see step 7).

### web/scripts/build-twin-assets.mjs

- Run by hand: `pnpm twin-assets` (`node scripts/build-twin-assets.mjs [--preview]`) after fetching the sources with `git submodule update --init --checkout --depth 1 assets-src/SparkFun_XRP_Controller assets-src/XRP-3D-Printing-Files` (`update = none` keeps a plain `git submodule update --init` and Vercel from downloading the ~100 MB SparkFun repo). If a source file is missing, the script exits with that command as the hint. It writes only the files listed under "Assets"; the output is deterministic (fixed `asset.generator` `"XRPCode build-twin-assets"`, no timestamps), so re-running on the same submodule commits gives byte-identical files.
- Steps:
  1. **Board.** Read `assets-src/SparkFun_XRP_Controller/docs/assets/3d_model/web_model.glb` with `NodeIO`. It is a KiCad export: meters, +Y up, board centered at the origin with its top face at y ≈ 0.0016, the PCB edge with the Qwiic, line and rangefinder connectors (KiCad y min) toward −Z, the motor L/3 connectors toward −X, and every component a node named by its reference designator. Put all children of its scene under one new node `board`, untouched. The `board` node's transform is `assembly.json` `board.transform` (it includes a 180° turn about Y so the sensor edge faces the robot's front, +Z, and Motor L sits at +X, the robot's left).
  2. **Printed parts.** For each entry of `assembly.json` `parts` with `include: true`, read the 3MF with `threemf.mjs` and add one mesh node named `name` with one material (`color`, metallic 0, roughness 0.8) and the entry's `transform`. Only `frame` (`Single Part Frame V1.3.3MF`) has `include: true`; `wheel_l`, `wheel_r` (`Wheel bigger bore.3mf`), `battery_cover` (`Battery Cover 3.3mf`), the lifter, ultrasonic clip and reflectance bracket are listed with `include: false` (the wheels and cover are not part of the model). The frame placement comes from a hand assembly in Fusion 360 (2026-12-12): the board STEP at its own origin (Z up, USB edge toward −Y) and the frame occurrence placed around it. Fusion coordinates map to the model as `(x, y, z)_model = (−x, z, y)_fusion + board translation`, which gives the frame `translation_mm [-75.54, 35.77, -46.31]`, `rotation_deg [0, -90, 0]` (the board keeps `[0, 38, 37]`, `[0, 180, 0]`). The frame keeps only the 3MF object `body202639` (`"objects": ["body202639"]`, passed to `readThreeMF`): the file's 7 other small bodies are slicer helper shapes, hidden in the Fusion assembly. The frame proxy box is the real frame's bounding box in the model (`box_mm [190.5, 35.2, 192.5]`, `offset_mm [-0.35, 31.9, 44.6]`).
  3. **License gate.** A part whose `license` is `"unknown"` (all Open-STEM parts today) is used only when the top-level `allowUnknownLicense` is `true`; it is `true` (decision 2026-12-12, issue #104: the Open-STEM parts are open source and are used without a license check), so the real meshes ship; the gate and proxies stay for parts that may need them later. Otherwise `proxies.mjs` builds the part's `proxy` from `assembly.json` instead (`{"box_mm": [w, h, d]}` or `{"cylinder_mm": [diameter, width], "axis": "x"}`, same `name`, `transform` and `color`), so the model always has a node for every included part.
  4. **Board map.** For each entry of `connectors.json`, find the node named `ref` under `board` (missing → the build fails with the reference name). `position` = `[center x, max y, center z]` of that node's bounding box in `board`-local coordinates, rounded to 0.1 mm, with `normal` `[0, 1, 0]`; for `face: "+z"`: `[center x, center y, max z]` with `normal` `[0, 0, 1]`. Every normal is a unit vector in board-local axes (the scene applies the board's world rotation, `portEnds`). Checked 2026-12-16 (#137): every JST socket (Qwiic J12–J15, motors J16–J19: KiCad footprints `JST_SMD_1.0mm-*_Vertical`, measured in `web_model.glb` 4.3 mm tall × 3.6 mm deep, i.e. top-entry) and every servo/expansion header is plugged from the top, so `"top"` is correct for them; only J1 (power jack) and J2 (USB-C) are edge-entry (`"+z"`). Other faces (`"-z"`, `"+x"`, `"-x"`) are accepted by the build (`[center x, center y, min z]` / `[max x, center y, center z]` / `[min x, center y, center z]` with normals `[0,0,-1]`, `[1,0,0]`, `[-1,0,0]`) for future boards, but no current connector uses them (for `perPin` entries: one record per pad, x and z from the pad's KiCad position mapped to board-local coordinates, `x = (kx − ox) / 1000`, `z = (ky − oy) / 1000` with `(ox, oy)` the center of `readBoardOutline`, y = the node's max y; checked: J16's footprint origin maps onto its node's center). `pins` = the nets of that footprint's pads from `kicad.mjs` (`assets-src/SparkFun_XRP_Controller/Hardware/SparkFun_XRP_Controller.kicad_pcb`), in pad order, de-duplicated, keeping only nets that start with `GPIO` or `MOTOR_`. The entry is written to each board listed in its `boards`.
  5. **Motors.** Build `xrp-motor.glb` and `n20.glb` from `assembly.json` `motors`: if `source` is provided, read its multi-color groups with `threemf.mjs` `readThreeMFGroups`, apply `transform` so the shaft base is at the origin and shaft points along +X, add the empty `connector` node at `connector_mm` (at the back of the motor/can), and optimize (`normals()`, `dedup()`, `weld()`, `prune()`, `reorder()`, `quantize()`, `meshopt()`); otherwise fall back to `proxies.mjs` `motorDocument(spec)`.
  6. **Optimize.** `dedup()`, `weld()`, then `simplify()` with `MeshoptSimplifier`, starting at error 0.0001 and doubling until the whole model is within the triangle budget (the SparkFun board alone is about 233 000 triangles); `prune()`; `reorder()` + `quantize()`; write with `EXT_meshopt_compression`. No `join()`/`flatten()`, so the board's reference-designator nodes survive. Fails if the result is over 3 MB.
  7. **Credits.** Write `CREDITS.md`: for each source file used, the repository, its submodule commit (`git -C <submodule> rev-parse HEAD`), the file path, the license (CC BY-SA 4.0 for the SparkFun files; "unknown, used with Open-STEM's permission" or omitted when the gate is off) and "converted, simplified, recolored and assembled by XRPCode". `xrp.glb` and `board-map.json` are CC BY-SA 4.0 (share-alike of the SparkFun board).
  8. Print a summary: triangles per top-level node, output sizes.
- `--pictures`: additionally renders `motors/xrp-motor.png` and `motors/n20.png` (256 × 192, transparent background, each motor seen from front-left 30° above, fitted to its bounding box) with the same Playwright page as `--preview`.
- `--preview`: additionally renders front, side and top PNGs (1024 × 768) of `xrp.glb` to `tmp/twin-preview/` using Playwright's Chromium and a minimal three.js page, for the hand-fitting in step 2.

### web/scripts/twin-assets/assembly.json

- `{"allowUnknownLicense": false, "board": {"source", "license": "CC-BY-SA-4.0", "transform"}, "parts": [{"name", "source", "license", "include", "color", "transform", "proxy", "objects"?}], "motors": {"xrp-motor": {...}, "n20": {...}}}`. `transform` = `{"translation_mm": [x, y, z], "rotation_deg": [x, y, z], "scale": 1}`, rotations applied in XYZ order; `source` paths are relative to the repository root.

### web/scripts/twin-assets/connectors.json

- An array of `{"ref", "id", "label", "kind", "motorIndex"?, "servoIndex"?, "perPin"?, "face"?, "boards": ["xrp-2350", "xrp-beta"?]}` (board ids). `face` (issue #92, #137) names the side of the part where the plug goes in, in board-local axes: `"top"` (default), `"+z"` (the board edge with the USB-C and battery jack), `"-z"`, `"+x"` or `"-x"`. J1 and J2 have `"face": "+z"`. The table, read from `SparkFun_XRP_Controller.kicad_pcb` (v20) pad nets:

  | ref | id | label | kind | index | beta |
  |---|---|---|---|---|---|
  | J16 | motor_l | Motor L | motor | 1 | yes |
  | J18 | motor_r | Motor R | motor | 2 | yes |
  | J17 | motor_3 | Motor 3 | motor | 3 | yes |
  | J19 | motor_4 | Motor 4 | motor | 4 | yes |
  | J8 | servo_1 | Servo 1 | servo | 1 | yes |
  | J9 | servo_2 | Servo 2 | servo | 2 | yes |
  | J10 | servo_3 | Servo 3 | servo | 3 | no |
  | J11 | servo_4 | Servo 4 | servo | 4 | no |
  | J15 | rangefinder | Rangefinder | rangefinder | | yes |
  | J12 | line | Line sensor | line | | yes |
  | J14 | qwiic_0 | Qwiic (I2C0) | qwiic | | yes |
  | J13 | qwiic_1 | Qwiic (I2C1) | qwiic | | no |
  | J7 | exp_j7 | Expansion header J7 | io (perPin) | | no |
  | J6 | exp_j6 | Expansion header J6 | io (perPin) | | no |
  | J5 | exp_j5 | Expansion header J5 | io (perPin) | | no |
  | J4 | exp_j4 | Expansion header J4 | io (perPin) | | no |
  | J3 | swd | Debug (SWD) | io | | no |
  | SW4 | button | User button | button | | yes |
  | SW2 | reset | Reset button | button | | yes |
  | SW3 | boot | Boot button | button | | yes |
  | SW1 | power_switch | Power switch | power | | yes |
  | D4 | rgb_led | RGB LED | led | | no |
  | J1 | power | Battery | power | | yes |
  | J2 | usb | USB-C | power | | yes |

  Checked 2026-12-12 (issue #90) against the pad nets and SparkFun's `docs/hardware_overview.md`. J4–J7 are the four 1×20 rows of the two 2×20 expansion headers (J7/J6 left pair, J5/J4 right pair); every pad is its own connector (`perPin`).

### web/scripts/twin-assets/threemf.mjs

- `readThreeMF(path, options = {}): Promise<{positions: Float32Array, indices: Uint32Array}>`: unzips with `fflate`, parses `3D/3dmodel.model` and any `3D/Objects/*.model` it references (`p:path`) with `fast-xml-parser`, resolves `<component>` and `<item>` transforms (3 × 4 row-major matrices), merges every build item into one indexed mesh, and converts `unit` (`millimeter` default, also `micron`, `centimeter`, `inch`, `foot`, `meter`) to meters. Colors and materials in the file are ignored. `options.objects` (optional `string[]`): when given, only mesh objects whose `name` attribute is in the list are emitted (components and build items that reference other mesh objects are skipped, with their transforms still applied to the kept ones); a listed name that no mesh object in the file has throws `Unknown 3MF object "<name>" in <path>`.
- `readThreeMFGroups(path): Promise<{color: string | null, positions: Float32Array, indices: Uint32Array}[]>`: same 3MF parser, grouping triangles by resolved `<m:colorgroup>` hex color (`pid`/`pindex` on `<object>` or `pid`/`p1` on `<triangle>`) so multi-color exports (e.g., motors) preserve their colors.

### web/scripts/twin-assets/kicad.mjs

- `readFootprints(path): Map<ref, {value, at: [x, y, rotDeg], pads: {number, net, at: [x, y]}[]}>`: a small S-expression reader for `(footprint … (at x y rot) (property "Reference" …) (pad … (at x y) (net N "name")))`; net names have KiCad's `{slash}` replaced by `/`. `pad.at` is the pad's **board** position in KiCad mm (footprint `at` plus the pad offset rotated by the footprint rotation: KiCad's y axis points down and positive angles turn counter-clockwise on screen, so `x' = x cos θ + y sin θ`, `y' = −x sin θ + y cos θ`).
- `readBoardOutline(path): {min: [x, y], max: [x, y]}`: the bounding box of the `Edge.Cuts` graphics (`gr_rect` start/end, `gr_line` start/end); no outline → throws.

### web/scripts/twin-assets/proxies.mjs

- `boxMesh(doc, sizeMm)`, `cylinderMesh(doc, diameterMm, lengthMm, axis, segments = 32)`, `motorDocument(spec): Document`: plain glTF-Transform primitives (positions, normals, indices).

### core/src/twin/twin-file.ts (re-exported by web/src/twin/twin-file.ts)

`/lib/xrpcode/twin.json` on the robot (≤ 8 KB, compact JSON):

```json
{"version": 1,
 "notes": {"servo_1": {"text": "Claw servo", "link": "/docs/hardware/servos", "position": [0.02, 0.1, 0.05]}},
 "motors": [{"id": "m1", "type": "n20", "port": "motor_3", "label": "Lift", "position": [0.05, 0.08, 0.02], "rotation": [0, 1.57, 0]}],
 "chassis": "custom",
 "model": {"sha256": "<hex>", "name": "my-xrp.glb", "bytes": 734000,
           "transform": {"scale": 0.001, "rotation": [0, 0, 0], "position": [0, 0, 0]},
           "board": {"position": [0, 0.06, 0], "rotation": [0, 0, 0]}},
 "updated": 1763680000}
```

- `interface TwinFile` matching the JSON. `chassis: "standard" | "none" | "custom"` (issue #99) is what the page shows: the standard XRP chassis, no chassis (the board alone), or the custom model. `model` is the stored custom model reference (or `null`); it is kept when the user switches to another chassis, so switching back needs no new import. A missing `chassis` (files written before #99) parses as `model ? "custom" : "standard"`. Rotations are Euler XYZ radians; positions meters.
- `notes[connectorId]`: `text` ≤ 500 characters; `link` optional: an `https://` URL or a site path starting with `/docs/`; `position` optional (issue #101): where the note's card floats in the scene (`Vec3`, meters, finite numbers); missing → `defaultNotePosition` (see NoteCards).
- `motors`: at most 4; `type: "xrp-motor" | "n20"`; `port` any connector id of the board (issue #101: not only motor ports; a non-empty string of at most 64 characters) or `null` (not connected); two motors may not share a port.
- `validateTwin(t): string | null` (first problem, or null) checks the rules above and that `chassis` is `"custom"` only when `model` is set ("Custom chassis without a model"). `MOTOR_PORT_IDS` (`motor_l`, `motor_r`, `motor_3`, `motor_4`) is still exported (the board map's motor connectors) but no longer limits `port`.
- `parseTwin(text): TwinFile` (invalid or missing → `emptyTwin()`; unknown fields are dropped); `serializeTwin(t): string` (compact; throws `TwinTooLargeError` above 8 KB, which the UI reports as "Too many notes").
- `emptyTwin(): TwinFile` (`chassis: "standard"`).

### core/src/twin/twin-changes.ts (#188)

- `isConnectorId(id): boolean`: a connector id of the XRP boards (all ids of `board-map.json`; a test keeps the two in step).
- `newMotor(twin, type): TwinMotor`: id `m<n>` (lowest free), label `Motor <n>`, not connected, the first free slot beside the robot (positions under AddMotorMenu). Used by the page and by `applyTwinChanges`.
- `TwinChanges = {chassis?, remove_motors?: id[], motors?: {id?, type?, port?, label?, position?, rotation?}[], clear_notes?: connectorId[], notes?: {connector, text, link?, position?}[]}`.
- `applyTwinChanges(twin, changes): TwinFile`: a changed copy. Removals come first (a freed port can be reused). A motor without `id` is added with `newMotor` defaults (`type` required); with `id` only the given fields change. A note replaces the text; left-out `link` and `position` are kept. Unknown motors or connectors and `validateTwin` problems throw an `Error` with a readable text.

### web/src/twin/reload.ts (#188)

- `requestTwinReload(robotId)` / `onTwinReload(cb: (robotId) => void): () => void`: the agent changed the robot's file; the twin on screen reads it again.

### web/src/twin/twin-sync.ts

- `useTwin(robot: CurrentRobot): { twin: TwinFile; update(fn: (t) => TwinFile): void; saved: "saved" | "pending" | "saving" | "error"; source: "robot" | "cache"; error: string | null }`. `error` is "Too many notes" when an edit is refused for size. `robot.robotId === null` makes `update` a no-op (read-only). "Running" is `robot.summary.running ?? session.running` (reactive through Connection's summary).
  - Load: from the cache `localStorage["xrpcode.twin." + robotId]` immediately; then, if connected and not running, **one** `readFile("/lib/xrpcode/twin.json")`. The newer of the two (`updated`) wins; if the cache is newer, it is written back.
  - Save: `update` applies the change, sets `updated = now`, writes the cache at once, and writes the robot file debounced 2 s (only when connected and not running; otherwise `pending`, retried when the session becomes idle). The write goes through `writeFile`, which is atomic.
  - Never reads the file again while the page stays open (no polling), except on `requestTwinReload(robotId)` (#188): unsaved edits are dropped and the robot's copy wins over the cache whatever its `updated`; a failed read keeps the cache.

### web/src/twin/board-map.ts

- `loadBoardMap(): Promise<BoardMap>` (fetches `siteAssetUrl("/models/xrp/board-map.json")` once, cached). All `/models/...` asset URLs (`RobotModel.tsx`, `Motors.tsx`, `AddMotorMenu.tsx`, `board-map.ts`) resolve through Site's `siteAssetUrl` so the Digital Twin works on the robot-served page too (issue #87).
- `connectorsFor(map, boardId: BoardId | null): Connector[]`, with `boardId = boardIdFor(info)` (Robot setup's single board rule). No session info yet → `xrp-2350`. A board without an entry (`xrp-nano`, unknown) → `[]`, and the page shows "No connector map for this board yet" (notes and motors are then unavailable).

### web/src/twin/DigitalTwin.tsx

- `<DigitalTwin robot: CurrentRobot>`: full-area `<Scene>` with overlays:
  - Overlays (issue #70): one `absolute inset-x-3 top-3 flex flex-col gap-2` column (`pointer-events-none`, children `pointer-events-auto`): a row (`flex flex-wrap items-start justify-between gap-2`) with `<StatusPanel>` on the left and the toolbar on the right, then the status banners (centered, `max-w-md`, `text-xs` on phones). Nothing is positioned with per-breakpoint `top-*` offsets, so on a phone the overlays take at most two short rows. Phones below 640 px (issue #77): the row does not wrap (`flex-nowrap`), so it is one tidy top row: the collapsed `<StatusPanel>` is a compact chip on the left and the toolbar pill on the right; **Notes** is an icon button (`StickyNote` icon; the text label is kept for screen readers with `max-sm:sr-only`). The banners below are full width (`w-full`, `sm:max-w-md`), left-aligned text on phones, `py-1.5`.
  - Toolbar (issue #99, #101; there is no Reset view and no Notes button): from left to right the **Chassis** select (label "Chassis", options "Default chassis" (`standard`), "No chassis" (`none`), "Custom robot" (`custom`)), **Add motor** (opens `<AddMotorMenu>` under the button; disabled with title "At most 4 motors" at 4 motors, or without a connector map), **Replace file** (only while `chassis` is `custom`: opens `ImportModelDialog`), **Set cover photo** (a hint "Save this view as the robot's picture, shown on its card on the Connection page and in My robots" on hover or focus: our own `role="tooltip"` element linked by `aria-describedby`, not a native title, opening under the button, right-aligned, `w-56` and wrapping, so it stays on screen), and the save state ("Saved to robot", "Will save when connected", error). Below 640 px only the save state is shown (`max-sm:hidden` on the others: customizing is a laptop task). Read-only (no robot id): the toolbar is not rendered.
  - Choosing "Custom robot" with a model reference sets `chassis: "custom"`. Without one it opens a small modal "Custom robot" ("Add a 3D file of your robot: GLB, glTF, 3MF, STL or OBJ.") with **Choose file** (opens `ImportModelDialog`) and **Back** (closes it; the select keeps the previous chassis). Saving an import sets `model` and `chassis: "custom"` and selects the board (move gizmo) so the user can place it. Switching chassis never deletes the stored model; importing again replaces it.
  - **Set cover photo** renders the thumbnail from the **current** camera (`SceneHandle.capture("view")`), stores it with `saveThumbnail`, sets `localStorage["xrpcode.twin.cover." + robotId] = "1"` (a manual cover: the automatic thumbnail below then stops for this robot), and shows the status chip "Cover photo saved" for 2 s.
  - Selection: `{kind: "connector" | "motor" | "board", id}` or none. Clicking a connector light selects it and opens its `<ConnectorPopover>`. Clicking a motor (its body, not its port light) selects it and shows its move gizmo, **no popup**; clicking the selected motor again toggles the gizmo between move and rotate. While `chassis` is `custom`, clicking the board itself (not a light) does the same for the board (move and rotate it on the custom robot). Clicking empty space (`Scene` `onPointerMissed`) or pressing Escape clears the selection. While a motor or the board is selected, a hint chip at the bottom center says "Moving · click again to rotate" or "Rotating · click again to move".
  - Right-clicking a motor opens `<MotorContextMenu>` at the pointer (it does not open on a right-drag, which pans the view: the menu opens only when the pointer moved less than 4 px between press and release).
  - Wiring (issue #99): clicking a motor's port light starts a wire from that motor: the motor's saved wire is hidden and a live wire (`wireCurve`, drawn like a saved wire: `GlowingWire`) runs from the motor's connector to the point under the pointer (`event.point` of whatever the pointer is over, or of an invisible ground plane at y = 0 mounted only while wiring), updated on pointer move. Clicking any board connector that is free or used by this motor connects it (`port` = that id) and ends wiring (issue #101: any port). Clicking a connector used by another motor shows the hint "That port is in use" and keeps wiring. Escape, clicking empty space or the ground plane cancels (the old connection stays). While wiring, the hint chip says "Click a port on the board to connect" and the board's free connectors draw active (×1.5).
  - The selected connector's `<ConnectorPopover>`. Every note is also shown in the scene as a `<NoteCards>` card wired to its port (issue #101); clicking a card selects its connector (opens the popover), dragging it moves it and saves `notes[id].position`. There is no Notes drawer.
  - Automatic thumbnail: unchanged (below), except that it is skipped when the robot has a manual cover.
- Without a robot id (never connected): shows the standard model, read-only, with "Connect once to customize this robot".

### web/src/twin/AddMotorMenu.tsx

- `<AddMotorMenu onPick(type: MotorType) onClose>`: a small popover (`card`, `role="menu"`, label "Add motor") under the Add motor button with two picture buttons side by side: "XRP motor" (`/models/motors/xrp-motor.png`) and "N20 motor" (`/models/motors/n20.png`), each the picture (128 × 96, `alt=""`) above its name. Clicking one calls `onPick` and closes; Escape or a click outside closes.
- `DigitalTwin` adds the picked motor: id `m<n>` (lowest free), label `Motor <n>`, `port: null`, rotation `[0, 0, 0]`, position the first of `[0.12, 0.03, 0.04]`, `[-0.12, 0.03, 0.04]`, `[0.12, 0.03, -0.06]`, `[-0.12, 0.03, -0.06]` not used by another motor (beside the robot), then selects it (move gizmo) and shows the hint "Click the motor's glowing port, then a port on the board" for 4 s.

### web/src/twin/MotorContextMenu.tsx

- `<MotorContextMenu motor portLabel at: {x, y} onDisconnect onDelete onClose>`: a small `role="menu"` panel positioned at `at` (pixels inside the page container, clamped so it stays inside), titled with the motor's label and type, with **Disconnect** (only when `port` is set; sets `port: null`) and **Delete motor** (`text-danger`; removes the motor). Escape or a click outside closes.

### web/src/twin/Scene.tsx

- `<Canvas>` (React Three Fiber) with `frameloop="demand"` (renders only on interaction or change, to save laptop/phone power), `dpr={[1, 2]}`, a hemisphere light + one directional light, a ground grid, background from the theme.
- Props: `dark`, `view: "robot" | "board"` (`board` while `chassis` is `none`), `onPointerMissed()` (a click that hit nothing), children.
- `OrbitControls`: left drag rotates, wheel/pinch zooms, right drag / two-finger drag pans; zoom limits: min 0.03 m (close enough to click single header pins), max 2 m. The default camera is front-left, 35° above, looking at the view's target: `robot` → target `[0, 0.03, 0.04]`, distance scale 1; `board` → `BOARD_VIEW` (target = the origin `[0, 0, 0]`, distance scale 0.35). The default distance fits the canvas: `fitDistance(aspect) = aspect >= 1.2 ? 0.5 : 0.5 * 1.2 / max(aspect, 0.3)` times the view's distance scale (exported from `Scene.tsx`; the FOV is vertical, so a portrait phone needs the camera farther away). The default camera is applied when the canvas is created and again whenever `view` changes (switching chassis frames the new model); there is no Reset view.

### web/src/twin/RobotModel.tsx

- Props: `chassis` (from `twin.chassis`), `model`, `custom`, `boardSelected`, `gizmoMode`, `onSelectBoard()`, `onBoardChange(placement)`, `onBoard(board)`.
- **Stable identities (#155).** `useCustomModel(robot, model)` (exported here) returns a memoized object: the same object until one of its fields changes (`useMemo` over `status`, `scene`, `progress`, `error`, `notice`, `saving`, `retry`); `useRobotModel` likewise memoizes `{ ...state, retry }` (`retry` a `useCallback`). `RobotModel`'s `customRoot` memo depends on `custom.scene` (and `useCustom`, `model.sha256`, `model.transform`, `board`), never on the whole `custom` object. Why: `customRoot` re-running clones the scene and re-runs the board layout effects, which call `onBoard`; `DigitalTwin`'s `onBoard` bumps `placementVersion`, re-rendering `DigitalTwin`, so an unstable dependency is an endless render loop (the tab hangs as soon as a motor is selected). `DigitalTwin`'s `onBoard` bumps `placementVersion` only when it is called with a board (as now); a layout effect calls `onBoard` only when its own dependencies changed.
- Standard (`chassis: "standard"`, also the fallback for `custom` while the custom model is missing or loading): `useGLTF("/models/xrp/xrp.glb")`, every node shown.
- No chassis (`chassis: "none"`): the same clone with every top-level node except `board` hidden and `board.position` set to `[0, 0, 0]` (centered at the world origin; `portEnds`, motors and wires follow from `board.localToWorld`). `BOARD_VIEW` (exported) holds the camera settings `Scene` uses for this view.
- Custom (`chassis: "custom"` and `useRobotModel` status `ready`): renders the custom GLB with `model.transform`'s scale and rotation, **always on the ground**: after scale and rotation its bounding box is measured and the y position is set so the lowest point is at y = 0 (`model.transform.position` x and z are used; its y is ignored), plus the `board` node of `xrp.glb` placed at `model.board`, so connectors and notes still work on a custom chassis. The board placement (`board.position` / `board.rotation` from `model.board`) is applied in a `useLayoutEffect` (before paint and before the parent's next read) that then calls `onBoard(board)` again and R3F's `invalidate()` (the canvas renders on demand, so without it a changed placement, e.g. after **Replace file**, is not drawn until the next interaction, #113). Clicking the board (any of its meshes; the connector lights stop the event) calls `onSelectBoard`; while `boardSelected`, a `TransformControls` gizmo (`gizmoMode`: translate or rotate) moves it and `onBoardChange` saves the placement on release.
- Custom model not (yet) available: standard model plus a banner (rendered by `DigitalTwin` from the exported `customModelBanner(custom, model, bluetooth)`), by `useRobotModel` status (#141): `downloading` "Loading the custom model from the robot… <n>%" (with "(Bluetooth is slow: about <m> min)" over Bluetooth, estimated at 6 KB/s); `offline` "Connect to the robot to load its custom model (my-xrp.glb)."; `busy` "Stop the program to load the custom model."; `missing` "This robot's custom model (my-xrp.glb) is not on the robot. Import it again."; `too-large` "This custom model (my-xrp.glb, 3.2 MB) is too large to store on the robot (at most <budget>). Import it again to shrink it."; `error` the error text with **Try again**.

### web/src/twin/Connectors.tsx and ConnectorPopover.tsx

- One glowing marker per connector, colored by kind (issue #90, replaces the solid balls; issue #92: no solid core, the light is only the glow): an invisible hit sphere (`meshBasicMaterial` with `visible: false`, so it is not drawn but still raycast) plus a soft spherical glow (a camera-facing `Sprite` with a radial-gradient `CanvasTexture`, normal blending so it shows on the light theme too, `depthWrite: false`) (no pulsing: the canvas renders on demand). The glow's gradient (issue #95) is white-hot in the middle (solid white to 12 % of the radius), turns into the kind color by 30 %, then fades to transparent (55 % alpha at 55 %, 15 % at 80 %, 0 at the edge), drawn into one 128 px `CanvasTexture` per color (sRGB) with an untinted sprite, so it reads as a very bright light; opacity 1. Sizes: connectors hit radius 1.5 mm, glow 8 mm across; single header pins (`pin` set, 2.54 mm pitch) hit radius 0.9 mm, glow 2.6 mm. The marker sits **at** `position` (the port itself, no lift); the glow does not depth-test against the board part it sits on (`depthTest: false`, drawn after the board via `renderOrder`), so it is never half-buried in the connector. Hovered or selected: glow ×1.5. Markers with a note have no extra mark (issue #101: the note's card in the scene shows it). Hover → tooltip with `label`, and for a pin a second line `<group> · pin <pin>`; click → select. Prop `highlighted: ReadonlySet<string>` draws those markers active too (the free motor ports while wiring). The glow sprite and its texture are the exported `<Glow color size active>` and `getGlowTexture(color)`, reused by the motor lights. Only the hit sphere is raycast (the glow has `raycast` disabled), so neighbouring pins stay separately clickable.
- `connectorTitle(c)` (`board-map.ts`): `label`, plus ` (<ref> pin <pin>)` for a header pin (`GND (J4 pin 3)`); used by the Notes drawer and as the popover's accessible name. The popover's subtitle is `<group> · pin <pin>` for a pin (instead of the kind), and it hides the Pins line for a pin (the label already is the net).
- `<ConnectorPopover connector note onSave onDelete>` (a plain DOM panel that `DigitalTwin` shows in the **center** of the canvas (horizontally and vertically; decision 2026-12-03, issue #58), with a max height of the canvas minus 1.5 rem and its own scrolling (centering: a `pointer-events-none absolute inset-3 flex items-center justify-center` overlay; the panel root is `pointer-events-auto max-h-full overflow-auto` and is itself the scroll container, so its pop-in transform never changes the layout — a separate scrolling wrapper made the panel jump sideways when a scrollbar flashed during the animation, issue #64), not a drei `<Html>`, so it works on phones and in tests): label, kind, pin names, the motor connected to it (if any), a note textarea (500 characters), a link field (validated as above; site links open in the same tab, URLs in a new tab), and for `motor`/`servo` connectors a code hint, e.g. `EncodedMotor.get_default_encoded_motor(3)` / `Servo.get_default_servo(1)`.

### web/src/twin/Motors.tsx

- `<Motors motors selectedId gizmoMode wiringId portWorld(portId): {position, normal} | null onSelect(id) onContextMenu(id, clientX, clientY) onStartWire(id) onPlaced(id, position, rotation) onMotorConnector(id, point: {position, direction})>`.
- Each motor is drawn from its GLB. Clicking it (left button) calls `onSelect` (the parent toggles move/rotate when it is already selected); a right click (`onContextMenu`, browser menu prevented) calls `onContextMenu` with the pointer's client position. While selected, a `TransformControls` gizmo (`gizmoMode`) places it; changes are saved on release. While rotating, every Euler component within 8° of a multiple of 90° snaps to it (`snapAngle`, applied to the group in `onObjectChange`, issue #101); the board's gizmo on a custom robot does the same.
- `snapAngle(a, within = 8° in radians): number`: the nearest multiple of π/2 when `a` is within `within` of it, otherwise `a`.
- Prop `dark: boolean` (the resolved theme): the wires' look (see `GlowingWire`).
- Every `TransformControls` gets its object as a ref object (`object={{ current: obj }}`, memoized), never the bare `Object3D` (issue #100): drei attaches a bare object only if it passes `instanceof THREE.Object3D` against drei's own copy of three, which fails when the dev server loads two copies, and the gizmo then sits detached at the origin.
- Port light: a `<Glow>` (motor color, 8 mm, hit radius 1.5 mm) at the motor's `connector` node; hover tooltip "<label> · <port label or "not connected">" and a second line "Click to connect"; click → `onStartWire(id)` (stops the event, so the motor is not selected).
- Wire: a glowing white `GlowingWire` along `wireCurve(from, fromDir, to, toDir)`, from the motor's connector (`fromDir` = `wireDirection(type, rotation)`: the motor type's local wire exit direction `MOTOR_WIRE_DIR[type]` rotated by the motor's rotation; `MOTOR_WIRE_DIR` (exported from `Motors.tsx`, #137) is `{"xrp-motor": [-1, 0, 0], "n20": [-1, 0, 0]}`: for `xrp-motor` the wire leaves the connector housing's −X end face (#101), for `n20` it leaves the back of the can opposite the shaft, both −X in the motor frame (shaft along +X)) to the port (`toDir` = the port's world normal). Hidden while this motor is being wired. It follows the motor **while it is dragged** (issue #44): the gizmo's `onObjectChange` copies the group's position and rotation into a local `live` placement that the wire is built from (`wireStart(connectorLocal, position, rotation)`), cleared when the saved placement changes. The previous tube geometry is disposed when a new one is built. `onMotorConnector` reports the connector's world position and direction (for the live wire).
- `GlowingWire({ curve, dark })`: tubes along the curve, ignoring raycasts (`raycast` returns nothing) and tagged `userData.helper`. Dark theme: a glowing white wire, a core (radius 0.6 mm, `meshBasicMaterial` white, `toneMapped: false`) and a halo around it (radius 2 mm, white, additive blending, opacity 0.3, `depthWrite: false`). Light theme (issue #101): a black wire, only the core, colored `#111111`. Geometries are disposed when the curve changes or the wire unmounts. `LiveWire` takes `dark` too.
- `wireGeometry(curve, radius = 0.0006): TubeGeometry`: 32 segments along the curve, 6 around.
- `wireCurve(from, fromDir, to, toDir): CubicBezierCurve3`: control points `from + fromDir · k` and `to + toDir · k` with `k = max(0.015, 0.35 · |to − from|)` (directions normalized), so the wire leaves the motor backwards and enters the port along its normal. The live wire uses `toDir = (0, 1, 0)` at the pointer.

### web/src/twin/NoteCards.tsx

Notes as floating cards in the scene (issue #101). Rendered inside the canvas, next to `Motors`.

- `<NoteCards notes ports connectors dark readOnly onSelect onMove>`: `notes: TwinFile["notes"]`, `ports: Map<string, WireEnd>` (world position and normal of every connector), `connectors: Map<string, Connector>` (connector metadata `byId` for color and label), `onSelect(connectorId)`, `onMove(connectorId, position: Vec3)`. One card per note whose connector is in `ports`.
- Card (redesigned in #151): a drei `<Html zIndexRange={[20, 0]}>` (not `center`) at the note's position, so it is a flat 2D element that always faces the camera and keeps its screen size. The note's position is the card's **anchor**: the card's inner wrapper is shifted with `transform: translate(-50%, calc(-100% - 6px))`, so the card sits centered just above the anchor point.
  - Box: one rounded card (`rounded-xl bg-surface/95 shadow-pop backdrop-blur-md`, `w-max min-w-[6rem] max-w-[14rem]`, `overflow-hidden`), a 1.5 px border in the port color (`kindColor(connector.kind)` from `Connectors.tsx`, `border-line` when there is no connector), and a soft glow `box-shadow: 0 0 0 3px <color at 18% opacity>`.
  - Header (only with a connector, issue #114): a strip across the top tinted with the port color (`background: <color at 15% opacity>`), `px-2.5 py-1`, holding a small filled circle in the port color (`size-2 rounded-full`) and the port's short name `shortPortLabel(connector)` (`connector.pin ? `${connector.ref} #${connector.pin} · ${connector.label}` : connector.label`) in `text-[10px] font-semibold uppercase tracking-wide text-fg/80 truncate`.
  - Body: the note text, `px-2.5 py-1.5 text-xs leading-snug text-fg whitespace-pre-wrap break-words`. A note with a link shows a small link icon after the text (the link opens from the popover).
  - Anchor: a small dot (`size-2.5 rounded-full`, filled with the port color, `ring-2 ring-surface`) centered exactly on the note's position (below the card's bottom-center, connected to it by a 6 px stem in the port color), so the wire visibly plugs into the card.
  - `cursor-grab` (`cursor-grabbing` while dragged), `select-none`; the card's accessible name is `Note: <text>`; the whole card (header, body and anchor) is the drag/click target.
- Wire: a `GlowingWire` (same look as motor wires, `dark`) along `wireCurve(anchor, (port − anchor) normalized, port.position, port.direction)`, where the anchor is the note's position, so it ends at the anchor dot.
- Drag: pointer down on the card captures the pointer; each move casts a ray from the camera through the pointer (client coordinates relative to `gl.domElement`) and intersects the plane through the card's position facing the camera (normal = the camera's view direction), and the card and its wire follow (local state); on release `onMove` saves the new position. A press that moved less than 4 px is a click: `onSelect`. Read-only: no dragging, a click still selects.
- `defaultNotePosition(port: WireEnd): Vec3`: `port.position + port.direction · 0.03 + (0, 0.04, 0)` (just above the port; this is the anchor, the card sits above it).

### web/src/twin/ImportModelDialog.tsx and model-import.worker.ts

- Accepts one file: `.glb`, `.gltf` (single file with embedded buffers), `.3mf`, `.stl`, `.obj` (no `.mtl`); max input 50 MB.
- Worker steps:
  1. Load with the matching three.js loader.
  2. Convert to a glTF document (`GLTFExporter`, binary) and open it with glTF Transform.
  3. `dedup()`, `weld()`, `prune()`, `simplify({simplifier: MeshoptSimplifier, ratio, error: 0.001})` only when the triangle count is above 150 000 (target 150 000), `quantize()`, `meshopt()` compression (`EXT_meshopt_compression`). Materials and node hierarchy are kept (moving parts stay separate nodes).
  4. Return the GLB bytes, triangle counts before/after, and the bounding box.
  - Progress messages per step; errors are returned as text.
  - The conversion is the exported `convertModel(fileName, data, onProgress): Promise<{glb, trianglesBefore, trianglesAfter, bbox}>` (tests call it directly; the worker only wraps it). `.glb` input skips the three.js round trip (read with glTF Transform directly). `.3mf` needs `DOMParser`, which workers lack, so the dialog runs `convertModel` on the main thread for 3MF.
- Dialog: after conversion, shows a preview, the size before/after and the triangle count, and alignment controls: units (mm / cm / m / inch → `scale`), "Up axis" (Y or Z → rotation), rotate 90° around Y. `alignTransform(bbox, opts)` centers the rotated/scaled model at x = 0, z = 0 and puts its lowest point at y = 0 when `sitOnGround` is true (always true in the dialog; there is no "Sit on ground" option). **Save** (#141) uploads the GLB to the robot (`uploadRobotModel`, progress "Saving to the robot… <n>%", over Bluetooth with the estimate "about <m> min"), then caches it in `model-store` under its SHA-256, and only then `DigitalTwin` sets `twin.model` (so `twin.json` never references a file that is not on the robot). Save needs a connected session that is not running: otherwise it is disabled with the title "Connect the robot (and stop any program) to save the model to it". The dialog measures `robotModelBudget(session, currentModelBytes)` when it opens (or when the session appears) and passes it to the conversion as `maxBytes`; an upload error is shown in the dialog and nothing is changed. Then `DigitalTwin` sets `twin.model` and `chassis: "custom"` and selects the board. Every save (first import and **Replace file**) resets the board placement to `DEFAULT_BOARD_PLACEMENT = { position: [0, 0.06, 0], rotation: [0, 0, 0] }` (exported from `twin-file.ts`), even when the new file is the same as the old one (#113). `DigitalTwin.onSaved` clears any selection first, then sets the new model and selects the board with gizmo mode `translate`, and recomputes `portEnds` from the board after the placement is applied (it keeps a `placementVersion` counter, bumped each time `RobotModel` calls `onBoard` with a board, in the `portEnds` memo dependencies, so connector lights, note wires and motor wires follow the reset board in the same frame).
- Output above 20 MB is refused ("Simplify the model further in your CAD export").
- Robot budget (#141): `convertModel(fileName, data, onProgress, opts?: {maxBytes?: number})`. When `maxBytes` is given and the optimized GLB is larger, it re-simplifies from the welded document with decreasing triangle targets `[60000, 30000, 15000, 8000, 4000, 2000]` (each `simplify({ratio: target / triangles, error: 0.01})` + `quantize()` + `meshopt()`), stopping at the first result ≤ `maxBytes`. If even 2 000 triangles is larger, it returns an error "This model is too large for the robot even after simplifying (<size>, at most <budget>). Export a simpler model." Progress shows "Shrinking to fit the robot (<target> triangles)…". The dialog shows the final size against the budget ("412 KB of 1 MB available on the robot").
- One custom model per robot: importing again replaces it (the robot file is overwritten; the old cached file is deleted from the store).

### web/src/twin/model-store.ts

- `modelStore` (module singleton) on IndexedDB database `xrpcode`, stores `twinModels` (key robot id → `{sha256, bytes}`: since #141 only a cache of the robot's `/lib/xrpcode/model.glb`, so a device downloads it once) and `twinThumbnails` (key robot id → `Blob`), in every mode:
  - `sha256Hex(data: Uint8Array): Promise<string>` (#154): hashes with `crypto.subtle.digest("SHA-256", ...)` when available, falling back to pure TypeScript SHA-256 (FIPS 180-4) when `crypto.subtle` is absent (e.g. plain `http://<robot ip>`).
  - `getModel(robotId): Promise<{sha256: string; bytes: Uint8Array} | null>`, `putModel(robotId, sha256, bytes): Promise<void>` (verifies the SHA-256, ≤ 20 MB), `deleteModel(robotId): Promise<void>`.
  - `getThumbnail(robotId): Promise<Blob | null>`, `putThumbnail(robotId, blob): Promise<void>` (≤ 200 KB), `listThumbnails(): Promise<Record<string, string>>` (object URLs; the previous URL of a replaced thumbnail is revoked).
  - Calls `navigator.storage.persist()` once on first save.

### web/src/twin/robot-model-file.ts (#141)

Decision (2026-12-16, #141, following the 2026-11-16 platform discussion): the custom model travels with the robot. The GLB is stored on the robot as `/lib/xrpcode/model.glb` (one per robot), shrunk at import to fit the robot's free flash; IndexedDB (`model-store`) is only a SHA-256-checked local cache.

- Constants: `ROBOT_MODEL_PATH = "/lib/xrpcode/model.glb"`, `MAX_ROBOT_MODEL_BYTES = 1_048_576` (1 MiB), `ROBOT_FREE_RESERVE_BYTES = 262_144` (256 KiB kept free for programs and libraries), `BLUETOOTH_BYTES_PER_SECOND = 6000` (for time estimates only).
- `robotFreeBytes(session): Promise<number>`: `session.exec("import os;s=os.statvfs('/');print(s[0]*s[3])")`, parsed as an integer (same command shape as the Coding Panel's storage bar).
- `robotModelBudget(session, currentBytes = 0): Promise<number>`: `min(MAX_ROBOT_MODEL_BYTES, free + currentBytes − ROBOT_FREE_RESERVE_BYTES)`, floored at 0 (`currentBytes` is the size of the robot's current `model.glb`, which the new file replaces).
- `uploadRobotModel(session, bytes, onProgress?)`: `session.mkdir("/lib")`, `session.mkdir("/lib/xrpcode")`, then `session.writeFile(ROBOT_MODEL_PATH, bytes, onProgress)` (atomic through `.tmp` + rename, Connection). Refuses bytes larger than `MAX_ROBOT_MODEL_BYTES` with `RobotModelTooLargeError`.
- `downloadRobotModel(session, sha256, onProgress?): Promise<Uint8Array>`: `session.readFile(ROBOT_MODEL_PATH, onProgress)`; a missing file throws `RobotModelMissingError`; a SHA-256 (`sha256Hex`) different from `sha256` also throws `RobotModelMissingError` (the robot holds another file).
- `useRobotModel(robot: CurrentRobot, model: TwinFile["model"]): { status: "none" | "ready" | "downloading" | "offline" | "busy" | "missing" | "too-large" | "error"; bytes: Uint8Array | null; progress: number; error: string | null; notice: string | null; saving: boolean; retry(): void }` (`notice`: the "only on this computer" text below; `saving`: a migration upload is in flight, shown as the save chip):
  - `model === null` → `none`.
  - Cached (`modelStore.getModel(robotId)` with the same `sha256`) → `ready` with the cached bytes, without touching the robot.
  - Not cached: no session → `offline`; running → `busy` (retried when it stops); otherwise `downloading` (progress 0–1 from `readFile`), then `putModel` and `ready`; `RobotModelMissingError` → see migration below, else `missing`; other errors → `error` (`retry()` tries again).
  - Migration of models imported before #141 (cached here but absent on the robot): when the cache has the model (same `sha256`) and a session is idle, the hook checks once per page load whether the robot has the file (`session.listDir("/lib/xrpcode")` contains `model.glb` with size `model.bytes`); if not and `model.bytes <= robotModelBudget(session, sizeOfAnyExistingRobotModelGlb)`, it uploads it (a failed migration upload is ignored: the model keeps working from the cache and is not retried in that page load) in the background (no UI besides the save chip "Saving model to robot…"); if it is too large, status stays `ready` on this device and a small notice says "This custom model (my-xrp.glb, 3.2 MB) is only on this computer: it is too large for the robot. Import it again to shrink it." A device without the cache and without the robot file gets `missing` (or `too-large` when `model.bytes > MAX_ROBOT_MODEL_BYTES`).
  - The hook is keyed by `robotId` + `sha256`; a download in flight is abandoned (its result ignored) when they change or the component unmounts.

### web/src/twin/thumbnail.ts

- `saveThumbnail(robotId, blob)` stores it (skipped above 200 KB) and fires `THUMBNAIL_SAVED_EVENT` (from `ThumbnailProvider.tsx`) so the provider refreshes. `Scene`'s ref handle (`SceneHandle`: `capture(from: "default" | "view" = "default")`) renders with the grid, markers and gizmos (objects with `userData.helper`) hidden, from the view's default camera at distance 0.45 (`default`), or from a copy of the current camera (`view`, for Set cover photo). `view` (#115): the check is `(camera as PerspectiveCamera).isPerspectiveCamera` (never `instanceof`, which fails when two copies of `three` are bundled, #100); the copy takes `fov`, `zoom`, `near`, `far`, `position` and `quaternion`. Framing: the capture is square (`256 × 256`, matching the square `object-cover` thumbnails on robot cards), and the copy's vertical `fov` is set so the square shows the part of the view the user sees: with the viewport aspect `a = width / height`, if `a >= 1` (wider than tall) the square covers the central `height × height` region, so `fov` stays; if `a < 1` (taller than wide) the square covers the central `width × width` region, so `fov = 2 · atan(tan(fov / 2) · a)` (in degrees). The copy's `aspect` is `1` and `updateProjectionMatrix()` is called. `default` captures stay `320 × 240`.
- `renderThumbnail(gl, scene, camera): Promise<Blob>`: renders 320 × 240 from the default camera on a transparent background to an offscreen render target, encodes WebP (quality 0.8; PNG if WebP encoding is unsupported).
- Rendered automatically after the model finishes loading the first time for a robot, and after model/motor/chassis changes (debounced 3 s), unless the robot has a manual cover (`localStorage["xrpcode.twin.cover." + robotId]`); stored with `putThumbnail`. The manual-cover check is made again inside the timer callback, after `capture()` resolves and right before storing, so a **Set cover photo** click during the 3 s wait or the capture is never overwritten (#115).

### web/src/twin/ThumbnailProvider.tsx

- `<TwinThumbnailProvider>`: provides Connection's `ThumbnailContext` with `(robotId) => string | null`, backed by `modelStore.listThumbnails()` (loaded once, refreshed when a thumbnail is saved). Mounted by Site in the root layout inside `ConnectionProvider`.

### web/src/twin/StatusPanel.tsx

Uses only data Connection already holds: `robot.summary` and the cached `session.info()` (no extra commands).

- Connection: state, current transport, and its `detail` (USB port name, Bluetooth device name, or IP); other transports that are available.
- Wireless mode: `"Wi-Fi"` or `"Bluetooth"` (from `/lib/xrpcode/config.json` via `readConfig(session)` / `wirelessMode(cfg)` once when idle and `open`, or cached when running; issue #121).
- Wi-Fi: configured (yes/no), SSID, connected, IP from `info().wifi`; if connected over Wi-Fi, RSSI from the last `/xrp/status` reply Connection received (`summary.transports.wifi.detail` is the IP; the panel calls `fetchRobotStatus(ip)` **once** when it opens, and on a **Refresh** click).
- Robot: name, short id, model, firmware, XRPLib version, XRP local service version (with "update available" when it differs from `SERVICE_VERSION`), running.
- Collapsible; on phones collapsed by default. Collapsed below 640 px it is a compact chip (`max-sm:w-auto`, `p-2`); open, or on wider screens, it is `w-64`.

### Interfaces this module relies on in other modules (already in their specs)

- Connection: `ThumbnailContext` (`React.createContext<(robotId: string) => string | null>(() => null)`) in `react.tsx`; `RobotCard` shows the image when it returns a URL.
- Site: mounts `<TwinThumbnailProvider>` in the root layout inside `ConnectionProvider`.
- Site: `web/package.json` script `twin-assets` and its dev dependencies.

## Tests

- `tests/web/twin/robot-model.test.tsx` (#155): `useCustomModel` returns the same object across re-renders when nothing changed (renderHook + rerender, mocked `useRobotModel`/`loadGlb`); rendering `RobotModel` with a ready custom model inside a test `Canvas` stub calls `onBoard` a bounded number of times (≤ 3) across 5 parent re-renders with fresh-but-equal props.

### tests/web/twin/twin-file.test.ts

- The example file round-trips; invalid JSON → `emptyTwin()`; notes over 500 characters, bad links (`javascript:`), five motors, two motors on one port and a bad note position (`[0, "a", 0]`) are rejected; a motor on a non-motor port (`servo_1`) and a note with a position round-trip; a file over 8 KB throws `TwinTooLargeError`. A file without `chassis` parses as `"custom"` when it has a model and `"standard"` otherwise; `chassis: "custom"` without a model is rejected; `"none"` round-trips.

### tests/core/twin/twin-changes.test.ts (#188)

- Adds motors in free slots, changes one without losing its other fields, reuses a freed port, sets and clears notes, explains impossible changes; every id of `board-map.json` is a known connector.

### tests/web/twin/twin-sync.test.ts (mock session, fake timers)

- Exactly one `readFile` on load; the newer of cache and robot wins (and a newer cache is written back); updates write the cache immediately and the robot once after 2 s for a burst of changes; while running, saves stay `pending` and are written when the session becomes idle; a reload request for this robot reads again and takes the robot's copy, dropping an unsaved edit (#188).

### tests/web/twin/model-import.test.ts (Node worker harness)

- #141: a generated 200 000-triangle mesh converted with `maxBytes: 200_000` returns a GLB ≤ 200 000 bytes with fewer triangles; with `maxBytes: 1_000` it returns the "too large for the robot" error.
- A small STL and a 3MF fixture convert to a valid GLB (re-loaded with `GLTFLoader`) that uses `EXT_meshopt_compression`; a 200 000-triangle generated mesh is simplified to ≤ 150 000 triangles; node count is preserved for a two-node fixture; an unsupported extension is refused.

### tests/web/twin/robot-model-file.test.ts (mock session, fake-indexeddb) (#141)

- `robotModelBudget`: free 900 000, current 0 → 637 856; free 5 000 000 → 1 048 576; free 100 000 → 0; with `currentBytes` 300 000 and free 500 000 → 537 856.
- `uploadRobotModel` creates `/lib/xrpcode` and writes `ROBOT_MODEL_PATH`; bytes above 1 MiB throw `RobotModelTooLargeError` without writing.
- `downloadRobotModel` returns the bytes when the SHA-256 matches; a different file or a missing file throws `RobotModelMissingError`.
- `useRobotModel`: cached model → `ready` with no session reads; not cached + idle session holding the file → `downloading` then `ready` and the cache is filled; no session → `offline`; running → `busy`; robot without the file and no cache → `missing`; cached legacy model absent on the robot and within budget → uploaded once (a second render does not upload again).

### tests/web/twin/model-store.test.ts (fake-indexeddb, mocked fetch)

- `modelStore` put/get/delete for models and thumbnails; a wrong SHA-256 or a model over 20 MB is refused; `listThumbnails` returns one URL per stored thumbnail and revokes a replaced one; `sha256Hex` falls back to pure-JS SHA-256 when `crypto.subtle` is missing (#154).

### tests/web/twin/digital-twin.test.tsx (React Three Fiber test renderer)

- Connectors from a test board map are rendered by the R3F test renderer and clicking one calls `onSelect`; with the canvas mocked, there is no Notes button and the Chassis select comes before Add motor in the toolbar; `ConnectorPopover` saving a note calls `onSave` with it; Set cover photo is described by a hint mentioning the Connection page; Add motor shows the XRP motor and N20 pictures and clicking "N20 motor" adds an unconnected N20 named "Motor 1"; there is no Reset view button; choosing "Custom robot" without a model shows the "Custom robot" prompt and **Back** leaves the select on "Default chassis"; choosing "No chassis" saves `chassis: "none"`; `MotorContextMenu` calls `onDelete` from **Delete motor** and shows **Disconnect** only for a connected motor; a twin with a model missing from the store shows the "on another computer" banner; `StatusPanel` shows SSID and IP from `info()` and calls `fetchRobotStatus` only once.
- #113: saving `ImportModelDialog` twice (Replace file) after the board was moved calls the twin update with `model.board` equal to `DEFAULT_BOARD_PLACEMENT`, and the board ends up selected in translate mode. #115: with fake timers, clicking **Set cover photo** while the automatic 3 s thumbnail timer is pending (or its `capture()` is pending) leaves the manual cover stored: `putThumbnail` is not called by the automatic timer afterwards.

### tests/web/twin/scene.test.ts

- `wireStart(new Vector3(0.01, 0, 0), [0.1, 0, 0], [0, Math.PI / 2, 0])` is `(0.1, 0, -0.01)` (within 1e-9): the connector offset is rotated, then translated.
- `wireCurve(from, (−1, 0, 0), to, (0, 1, 0))` starts at `from`, ends at `to`, its first control point is behind `from` along −X and its last control point is above `to`, both at `max(0.015, 0.35 · distance)`.
- `snapAngle(Math.PI / 2 + 0.1) === Math.PI / 2`, `snapAngle(-Math.PI + 0.05) === -Math.PI`, `snapAngle(0.5) === 0.5`.
- `defaultNotePosition({ position: [0, 0, 0], direction: [1, 0, 0] })` is `[0.03, 0.04, 0]`.
- `fitDistance(1.6) === 0.5`, `fitDistance(0.45)` is larger than `1.2` (a portrait phone moves the camera back), and the result never exceeds the zoom limit of 2 m for aspects ≥ 0.3.
- `prepareStandardScene(scene, "none")` hides non-`board` children and puts `board` at `[0, 0, 0]`, matching `BOARD_VIEW.target`.
- `alignTransform` centers an off-origin bounding box in x and z around 0 and lifts `min.y` to 0.
- `viewCaptureCamera(camera, aspect)` (exported from `Scene.tsx`, used by `capture("view")`, #115): for a camera-like object with `isPerspectiveCamera: true` (not an `instanceof` match), `fov: 35`, `zoom: 2`, a position and quaternion, returns a camera with the same `zoom`, `near`, `far`, position and quaternion, `aspect` 1, and `fov` 35 for `aspect` 1.6 but `2·atan(tan(17.5°)·0.5)` for `aspect` 0.5.
- `wireDirection("xrp-motor", [0, Math.PI / 2, 0])` is `(0, 0, 1)` and `wireDirection("n20", [0, 0, 0])` is `(-1, 0, 0)` (within 1e-9) (#137).

### tests/web/twin/build-twin-assets.test.ts (Node, fixtures under `tests/web/twin/fixtures/`)

- `threemf.mjs`: a two-object 3MF fixture with one component transform gives the right vertex count and a bounding box that includes the transform; `unit="inch"` is scaled to meters. With `{objects: [name of one object]}` only that object's vertices are returned (still with its component transform); an unknown name throws.
- `kicad.mjs`: a fixture `.kicad_pcb` with two footprints returns their references and net names with `{slash}` → `/`. A footprint at `(10 20 90)` with a pad at `(2.54 0)` gives `pad.at` = `[10, 17.46]` (±1e-9); `readBoardOutline` of a `gr_rect` from `(0 0)` to `(60 50)` is `{min: [0, 0], max: [60, 50]}`. `displayNet("GPIO36{slash}USER_BUTTON")` (exported from the build script) is `GPIO36 · USER_BUTTON` and `displayNet("~{BOOTSEL}")` is `BOOTSEL (active low)`.
- The full script on a fixture tree (tiny board GLB with nodes `J16` and `J8`, a tiny frame and wheel 3MF, a matching `connectors.json`): with `allowUnknownLicense: false` the frame and wheels are proxies; with `true` they come from the 3MF; either way the nodes `board`, `frame`, `wheel_l`, `wheel_r` exist; `board-map.json` positions equal the fixture nodes' bounding-box tops; a `connectors.json` reference missing from the GLB fails the build; the triangle budget is met; two runs give byte-identical output.
- Against the committed assets (skipped when `web/public/models/xrp/xrp.glb` is absent): node `board` exists, every `xrp-2350` connector lies within the board's bounding box, the file is ≤ 3 MB; the board map has 80 expansion-header pins (`exp_j4_1` … `exp_j7_20`), `exp_j4_1` is labelled `GPIO36 · USER_BUTTON`, consecutive pins of one row are 2.54 mm apart (±0.1 mm), and all ids are unique.
  - #137: every connector `normal` in the committed board map has length 1 (±1e-6); `power` (J1) and `usb` (J2) have `[0, 0, 1]`; every other connector has `[0, 1, 0]`. A fixture connector with `face: "-x"` gets `normal` `[-1, 0, 0]` and `position[0]` equal to its node's min x.
