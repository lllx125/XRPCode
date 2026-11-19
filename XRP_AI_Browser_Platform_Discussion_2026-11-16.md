# XRP browser IDE and local AI agent — discussion notes

Date: November 16, 2026  
Scope: Experiential Robotics Platform (XRP), its official coding website, and a proposed browser-based coding platform.

These notes organize the questions, findings, and design options discussed. Recommendations are proposals, not completed implementations. Hardware performance, browser compatibility, and model conversion still need practical testing.

## 1. Project goal and constraints

Build a browser interface where users can:

- Write XRP programs with Codex or Claude Code.
- Read and update files on the robot, run programs, and inspect output and status.
- Access a powered robot from a phone or laptop on the same local network.
- Identify robots by name and open the appropriate robot page.
- View a reusable XRP 3D model and optionally upload a custom mechanical assembly.

Constraints and preferences:

- Host the main website on Vercel.
- Avoid paying for dedicated cloud computers or agent infrastructure.
- Run the coding agent on the user's laptop.
- Keep editing and chatting available when the robot disconnects.
- Support local-network access; internet access to the robot is outside the intended scope.
- Aim for a simple connection experience, ideally one click after initial setup and any required agent sign-in.

A free project can use open-source software and users' existing accounts. It cannot guarantee unlimited free AI inference, unlimited hosting, or that every subscription permits every integration.

## 2. What runs where

| Component | Proposed location | Responsibility |
|---|---|---|
| Browser UI | Laptop or phone browser | Editor, chat, file views, status, 3D rendering |
| Main website | Vercel | Deliver frontend and shared assets |
| Agent and local companion | User's laptop | Agent process, local project files, approvals, robot tools |
| AI model | Provider's service | Model inference using the user's permitted authentication |
| Robot service | XRP | Lightweight status, file transfer, program control, logs |
| Standard 3D assets | Website | Reusable board, chassis, motors, and other common parts |
| Optional custom mesh | XRP, subject to free space | Make the custom model travel with the robot |

**Recommended direction:** a local companion on the laptop, a browser UI, and a small Wi-Fi API on the XRP, with USB available for setup and recovery. An earlier prototype could reuse the official USB/Bluetooth programming approach.

“Agent runs locally” means the agent process and tools run on the laptop. It does not mean the AI model itself runs offline on the laptop.

## 3. XRP hardware and runtime limits

XRP uses a microcontroller rather than a Linux Raspberry Pi computer.

- Earlier beta hardware uses a Raspberry Pi Pico W / RP2040.
- The newer SparkFun XRP controller uses an RP2350B and advertises 16 MB flash and 8 MB PSRAM.
- The exact board revision matters. Do not apply the newer board's capacity to every XRP.
- Flash is persistent storage. RAM and PSRAM are working memory, not persistent file storage.
- Available filesystem space is smaller than the advertised flash capacity; query it on the actual robot.

The stock environment cannot run the normal Codex or Claude Code runtime. It also does not provide a standard Linux SSH server.

A small HTTP or socket service is plausible, but reliable coexistence with arbitrary user programs is the main engineering problem. MicroPython asynchronous tasks cooperate: a blocking loop can starve the network service. “Always reachable while powered” therefore needs a recovery strategy and testing; it is not automatically guaranteed.

### Would hosting a website slow the robot?

- An idle service waiting for requests should require relatively little CPU, but we have not measured this on XRP.
- Frequent telemetry, uploads, large responses, and active connections consume CPU and memory.
- Render the editor and 3D model in the browser.
- Keep robot endpoints small, limit polling, and avoid making networking part of a timing-critical motor-control loop.
- Test behavior during blocking programs, resets, Wi-Fi loss, and low-memory conditions.

## 4. What the official XRP coding website provides

The official site is primarily a single-page IDE with panels, menus, and dialogs rather than many separate subpages.

| Area | Features discussed |
|---|---|
| Connection controls | Connect/disconnect, robot identity, USB/Bluetooth selection and handoff |
| Editor | Multiple Python or Blockly tabs, Python editing and completion, generated Python from Blockly |
| Files | Robot filesystem, create/rename/delete files and folders, upload/export/save |
| Console | MicroPython REPL, printed output, errors, interactive commands |
| Dashboard | Sensor values, graphs, exposed variables, configurable widgets |
| Device maintenance | Firmware tools, updates, backup/restore |
| Drivers | Driver/library installation information and documentation |
| Settings | Theme, language, editor-related preferences |
| Help | User guide, API, curriculum, forum, issue reporting, changelog, privacy |
| Optional AI chat | XRPCode Buddy, subject to feature availability |
| Google integration | Drive-backed files and backup workflows |

Some features depend on the robot connection, sign-in, firmware, or feature flags. Source-code availability does not establish that every feature is enabled on the live deployment.

### Is the website open source?

The XRPWeb and legacy XRPCode repositories are public and use GPL-3.0 licensing. The XRP MicroPython library is also publicly available.

Reusing website code requires following its license. A new implementation can also learn from its protocol and architecture without assuming every component has identical licensing.

### What does Google sign-in do?

The integration provides Google Drive file and backup workflows, including application folders such as XRPCode and XRPCodeBackup.

- Open/save files and access them across devices through the account.
- Copy, back up, and restore files.
- The inspected integration uses the Drive “drive.file” scope, rather than requesting unrestricted access to all Drive files.
- Signing in does not connect the robot or authenticate Codex/Claude.

Drive could be an optional place for custom models, but account-backed files follow the account rather than automatically following a physical robot.

### What does the built-in AI chat do, and is it free?

The inspected XRPCode Buddy implementation is a Gemini-backed contextual tutor. It can use editor content, recent terminal output, conversation history, and XRP documentation to help explain and generate code.

Its intended tutoring flow progresses through hints, concepts, pseudocode, examples, and solutions. The implementation inspected returns chat text and code for the user to apply; it is not a complete agent that automatically edits files, runs programs, diagnoses failures, and retries.

Availability is feature-gated. We did not establish a published guarantee of free, unlimited use. Gemini quotas, model pricing, backend hosting, and deployment policy are separate from the website's open-source license.

## 5. Programming and communication interfaces

It helps to separate four layers:

| Layer | Purpose |
|---|---|
| USB serial / Bluetooth BLE | Carry bytes between computer and robot |
| MicroPython REPL / raw REPL | Execute commands and implement programming/file operations |
| XRPLib | Expose robot-specific motor, sensor, and other APIs |
| Dashboard / XPP messages | Exchange structured telemetry, controller input, and declared writable values |

The official browser implementation uses Web Serial for USB and Web Bluetooth for BLE. The Bluetooth implementation uses UART-style communication and additional data characteristics.

USB and Bluetooth can carry broadly similar programming operations, logs, and status, but identical support for every maintenance operation should not be assumed. Browser and operating-system support also differs, especially on phones.

### Can VS Code or another coding app work with XRP?

Yes. The official website is not the only possible client.

A local application can communicate with the robot's MicroPython serial interface. For example, mpremote can list devices, inspect files, copy programs, and execute code. Generic MicroPython extensions may help, but support for a particular XRP board and firmware must be checked.

A program run temporarily is different from a file copied onto the robot for persistent use.

WPILib also documents an XRP workflow in VS Code, but it uses a different firmware/runtime arrangement, with robot code running through the desktop simulation environment. It is not a drop-in replacement for the official MicroPython workflow.

We did not identify a dedicated extension providing the complete official XRPCode experience inside VS Code. This is a search finding, not proof that none exists.

### Can we SSH into XRP?

Not with the stock setup in the usual Linux sense. Use serial, the existing Bluetooth interface, or a purpose-built network API.

MicroPython WebREPL is a possible reference for network programming, but XRP support and integration must be verified rather than assumed.

## 6. Robot status and wiring visibility

A connection does not automatically reveal every possible measurement. The client must query it, or the running program must publish it.

| Information | What is practical or what needs qualification |
|---|---|
| Board and firmware identity | Query version and identity information |
| Battery | Read voltage; percentage requires a battery model and calibration |
| IMU | Acceleration and orientation estimates, depending on firmware/API |
| Motors and encoders | Counts, measured speed, and explicitly exposed control values |
| Distance sensor | Range measurement, including failure/no-reading cases |
| Reflectance sensors | Left/right readings |
| Filesystem | File list, file contents, available space |
| Program behavior | Printed logs, errors, and explicitly exposed variables |
| Custom telemetry | Targets, PID error, state-machine phase, etc., if instrumented |
| Motor current | UI fields alone do not establish working firmware measurements; inspected reads were commented out |

Computer-to-robot messages can include code/files, execution and interrupt commands, controller input, and updates to explicitly writable variables.

### Can we tell which ports or pins have something plugged in?

Not reliably in general.

- I²C scanning can detect responding addresses, but may not identify a physical socket on a shared bus.
- Encoder changes can provide evidence of motion; no changes can also mean a stationary motor.
- Ordinary PWM servos generally do not report whether a plug is attached.
- A missing distance reading can mean no target, a sensor problem, or an unplugged sensor.
- Known pin assignments describe intended wiring, not physical cable detection.

A useful UI should combine a user-confirmed wiring map with checks, using states such as **configured**, **responding**, **no response**, and **unknown**.

## 7. Connection policy: USB, Bluetooth, and multiple clients

The inspected official editor manages one active robot/transport connection per workspace. USB/Bluetooth switching is a handoff rather than two independent concurrent programming sessions.

| Situation | Practical interpretation |
|---|---|
| USB and Bluetooth to one official editor | Treat as one active transport with switching |
| Two apps opening the same serial port | Usually prevented by exclusive serial-port access |
| Multiple USB robots on one laptop | Possible at the device level; needs separate connection management |
| Multiple Bluetooth clients on one robot | Do not assume supported; firmware and controller limits need testing |
| Two independent programming clients | Shared REPL and program state can conflict even if transport allows it |
| Proposed Wi-Fi viewers | Multiple read-only viewers are a design option, subject to capacity tests |
| Proposed Wi-Fi controllers | Use a single control lease and serialize mutating commands |

Multiple viewers and multiple simultaneous programmers are different requirements.

## 8. Wi-Fi, local reachability, and robot names

XRP hardware supports Wi-Fi, and XRPLib includes web-server-related functionality. The official programming paths inspected were USB and Bluetooth; Wi-Fi programming would require additional integration.

Bluetooth can avoid changing the computer's Wi-Fi connection, particularly when a robot otherwise creates its own access point. School network restrictions can also matter. If both devices join the same router, Wi-Fi avoids that particular problem.

Higher Wi-Fi throughput is useful for files, but small control/status messages rarely need much bandwidth. Wi-Fi is not automatically more reliable in every classroom network.

### Proposed same-network workflow

1. Provision Wi-Fi credentials once, using USB or a setup access point.
2. A powered robot joins the local network and starts a small service.
3. The browser finds or selects the robot's local address.
4. Pair or authenticate the client.
5. Read status and use the coding/file interface.

Local network isolation, device sleep, firewall rules, browser permissions, and Wi-Fi loss can prevent access even on the same network.

### Naming robots and their pages

Keep a stable device ID separate from its editable display name.

- A public page such as https://example.com/r/my-xrp can select a robot and its saved local endpoint.
- A local hostname such as my-xrp.local could be convenient, but requires working mDNS support and testing.
- Renaming should update application metadata and any supported local hostname.
- A central website path does not itself make a private LAN robot accessible through the internet.
- Separate robot pages do not require a separate Vercel deployment per robot.
- Subdomains, DNS, HTTPS, and browser local-network permissions need deliberate handling; a name alone does not establish a connection.

## 9. Where to run the coding agent

| Option | Assessment |
|---|---|
| Hosted agent on our server | Requires compute, state, working directories, lifecycle management, and credentials. Poor fit for a zero-cost, no-server starting point. |
| Agent on Vercel | Useful for frontend and some APIs. A persistent coding-agent session still needs careful process/state design and must fit platform limits. |
| Agent on XRP | Standard Codex/Claude Code runtimes exceed the stock microcontroller environment. |
| Agent on user's laptop | Best match for the requested budget, local files, and continued work during robot disconnects. |

Avoid reducing the Vercel question to a blanket “websites cannot use WebSockets.” The relevant issue is the complete agent's process lifetime, files, state, and platform limits.

### Local companion responsibilities

The local companion would:

- Start or communicate with the agent through a supported integration.
- Stream chat, progress, approvals, and file changes to the browser.
- Manage the local project and robot adapter.
- Expose bounded robot tools: status, list/read/upload files, run, stop, logs, and telemetry.
- Keep agent credentials local and use official authentication flows.
- Pair the browser and restrict allowed origins and capabilities.

Codex App Server is a relevant structured integration. Claude Agent SDK is another integration path, but supported authentication and third-party subscription terms must be checked. Do not assume a normal Claude subscription can be reused in any custom application.

An MCP server could expose XRP tools locally. The XRP itself does not need to host a full agent or MCP runtime.

### Files and disconnections

Use the laptop project as the working copy.

- Separate “save locally” from “deploy to robot.”
- Keep editing and agent work available while XRP is disconnected.
- Import robot files deliberately.
- Compare versions or hashes before overwriting remote edits.
- Reconnect, inspect changes, then deploy.
- Stream logs and status when the connection is available.

For a first implementation, serving the UI from the companion avoids many cross-origin issues. A Vercel UI connecting to a local companion is possible but needs pairing, origin checks, and browser local-network permission testing.

A phone can view the robot directly without running an agent. To control the laptop agent from a phone, the laptop companion must be reachable over the LAN, authenticated, and awake; “localhost” on the phone means the phone.

## 10. Can a browser set up the bridge with one click?

An ordinary website cannot start an arbitrary local terminal command or install and launch a native coding agent just because the user signs in.

A practical simplified experience is:

1. Download and run a small companion once.
2. Bundle required dependencies where licensing and distribution permit.
3. Open the browser UI automatically.
4. Complete the provider's official sign-in flow.
5. On later visits, connect to the running companion, or launch it through an installed app mechanism.

A custom URL handler or optional auto-start can reduce repeat friction, but may still trigger browser or operating-system confirmation.

Having Codex installed is not sufficient by itself: the website still needs a supported local communication endpoint. WebAssembly does not automatically turn the normal native agent into a browser application.

## 11. 3D viewer, formats, and storage

Render models with Three.js or another browser 3D library. The browser uses the phone/laptop GPU; the XRP mainly serves files and status.

A useful split:

- Host reusable XRP geometry on the website.
- Store a small robot assembly description with part references, transforms, units, and joint mappings.
- Store a custom optimized mesh on XRP only when it fits the available storage.
- Keep the original CAD/export on the laptop.
- Optionally support account storage or browser IndexedDB. Browser storage does not automatically follow the robot across devices and may be evicted.

A single uploaded assembly file can contain multiple meshes and materials. It does not need to become one flattened mesh. Preserving moving parts is necessary for later articulation.

### Formats and Fusion export

| Format | Strengths | Limitations for this project |
|---|---|---|
| GLB / glTF | Good browser runtime format; geometry, hierarchy, colors, materials | Native Fusion GLB export was not established; conversion may be needed |
| 3MF | Compressed package; suitable Fusion mesh export; can contain components and color | Material support varies between exporters/loaders |
| Binary STL | Simple shape exchange; widely supported | No standard assembly hierarchy or dependable color/material support |
| OBJ + MTL | Common geometry/material exchange | Usually multiple files; material fidelity varies |
| STEP | Precise mechanical CAD and assembly data | Requires tessellation/conversion for a normal browser viewer |

A practical Fusion path is **Save as Mesh → 3MF → browser conversion/optimization → GLB**, subject to a representative assembly round-trip test. Use appropriate refinement rather than the highest setting by default.

Solid colors and basic metal/roughness properties are relatively cheap. Fusion-specific appearance settings may not transfer faithfully. We do not need image textures for the intended mechanical models.

### Approximate file sizes

Planning estimates for uncompressed, texture-free GLB are roughly **20–100 bytes per triangle**, depending on vertex sharing, attributes, hard edges, hierarchy, and metadata. These are estimates, not measured XRP/Fusion exports.

| Triangle count | Illustrative uncompressed GLB size |
|---:|---:|
| 1,000 | 20–100 KB |
| 5,000 | 100–500 KB |
| 10,000 | 0.2–1 MB |
| 25,000 | 0.5–2.5 MB |
| 50,000 | 1–5 MB |
| 100,000 | 2–10 MB |

Binary STL has a predictable size of 84 + 50 × triangle count bytes: about 2.5 MB for 50,000 triangles.

A modest mechanical assembly might fall around 1–5 MB before optimization, but threads, gears, fillets, and export refinement can increase it substantially. Part count alone is a poor size predictor.

A provisional target of 1–2 MB for an optimized custom XRP model is reasonable to investigate. The actual upload limit should depend on measured free storage, with space reserved for programs and libraries.

- Material definitions and uniform colors usually add little relative to geometry.
- Per-vertex colors add more attributes.
- Image textures can dominate size and decoded memory use.
- GLB is not automatically smaller than an already-compressed 3MF.
- File size, decoded RAM use, and rendering cost are different measurements.

### Open-source compression and simplification

Run processing in the browser, preferably a Web Worker, before uploading:

1. Import the export and check units/orientation.
2. Remove unused data and deduplicate safe duplicates.
3. Preserve material boundaries and moving parts.
4. Simplify geometry with an explicit error tolerance.
5. Quantize attributes where acceptable.
6. Apply Meshopt compression or consider Draco.
7. Preview the result and report actual size.
8. Upload in bounded chunks.

Relevant projects include glTF Transform, meshoptimizer, and Draco.

Reducing triangle count reduces geometry data. Merging meshes mainly reduces draw calls and is not a substitute for simplification. Reusing or instancing repeated geometry can help. Avoid blindly removing hidden faces or simplifying away holes, thin walls, and useful mechanical details.

Compression ratios and visual quality must be tested on actual Fusion assemblies. The robot can store compressed model bytes; decoding should happen in the browser.

## 12. Suggested implementation sequence

1. **Verify the target board:** hardware revision, firmware, available storage, and browser/OS targets.
2. **Prototype local robot access:** Wi-Fi status, files, logs, run/stop, and USB recovery.
3. **Test service reliability:** blocking code, resets, disconnects, concurrent viewers, and memory pressure.
4. **Build the laptop companion:** local project, supported Codex integration, paired browser UI, and robot tools.
5. **Add safe deployment:** explicit upload, version comparison, serialized commands, and a single controller lease.
6. **Add status and wiring UI:** publish selected telemetry and distinguish configured hardware from detected responses.
7. **Add robot names and discovery:** stable IDs, editable names, saved endpoints, and tested local discovery.
8. **Add 3D assets:** standard XRP model first, then Fusion import, optimization, and storage limits.
9. **Evaluate Claude integration:** validate authentication, terms, packaging, and UX separately.

## 13. Open questions and validation work

- Which XRP board revision is the first supported target?
- Can the Wi-Fi service remain responsive during realistic user programs?
- What recovery behavior works when user code blocks the interpreter?
- Which phone/laptop browsers support the required connections and permissions?
- How should pairing, control ownership, and discovery work on classroom networks?
- Which Codex/Claude integration and authentication methods are permitted and easiest to package?
- What are the actual idle/active CPU, memory, and throughput costs?
- How much filesystem space remains on a typical configured robot?
- Does the Fusion → 3MF → GLB path preserve the needed colors, materials, and hierarchy?
- What model sizes and simplification errors occur on representative assemblies?
- Which official-site features are enabled in the live deployment?

No software implementation, robot benchmark, or physical connection test was completed as part of this discussion.

## 14. Reference links

### XRP website, code, and hardware

- [Official XRPCode website](https://xrpcode.wpi.edu/)
- [XRPWeb source](https://github.com/Open-STEM/XRPWeb)
- [Legacy XRPCode source](https://github.com/Open-STEM/XRPCode)
- [XRP MicroPython source](https://github.com/Open-STEM/XRP_MicroPython)
- [XRPLib API](https://open-stem.github.io/XRP_MicroPython/api.html)
- [SparkFun XRP controller hardware overview](https://docs.sparkfun.com/SparkFun_XRP_Controller/hardware_overview/)
- [SparkFun XRP controller](https://www.sparkfun.com/sparkfun-experiential-robotics-platform-xrp-controller.html)

### Programming and agent integration

- [MicroPython mpremote](https://docs.micropython.org/en/latest/reference/mpremote.html)
- [MicroPython REPL](https://docs.micropython.org/en/latest/reference/repl.html)
- [MicroPython WebREPL](https://github.com/micropython/webrepl)
- [WPILib XRP programming](https://docs.wpilib.org/en/stable/docs/xrp-robot/programming-xrp.html)
- [Codex App Server](https://learn.chatgpt.com/docs/app-server)
- [Codex authentication](https://learn.chatgpt.com/docs/auth)
- [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview)
- [Claude legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)
- [Vercel function limits](https://vercel.com/docs/functions/limitations)
- [Chrome local network access](https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access)
- [Google Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)
- [Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing)

### 3D formats and optimization

- [Three.js model loading](https://threejs.org/manual/pages/loading-3d-models.html)
- [Three.js 3MF loader](https://threejs.org/docs/pages/ThreeMFLoader.html)
- [Fusion Save as Mesh](https://help.autodesk.com/cloudhelp/ENU/Fusion-Mesh/files/MESH-SAVE-AS-MESH.htm)
- [Fusion supported file formats](https://help.autodesk.com/cloudhelp/ENU/Fusion-Designs/files/TPD-SUPPORTED-FILE-FORMATS.htm)
- [glTF Transform](https://gltf-transform.dev/)
- [meshoptimizer](https://github.com/zeux/meshoptimizer)
- [Draco](https://github.com/google/draco)

