// A fake robot's Wi-Fi service for tests/e2e/robot-page-code.spec.ts (issue #87).
// Serves, on one origin like the real robot (XRP local, specs/xrp-local.md):
//   GET /             the bootstrap page of `robot/lib/xrpcode/page.py`, with its bundle URL
//                     pointed at the locally served site (default http://localhost:4173)
//   GET /xrp/status   the status JSON (snake_case, as on the wire)
//   GET /__file?path= (test only) a file's content on the fake robot
//   WS  /xrp/console  raw console bytes <-> a `FakeRobot` (tests/core/connection/fake-robot.ts)
// Usage: node tests/e2e/serve-fake-robot.mjs [port] [site origin]
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { WebSocketServer } from "ws";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const port = Number(process.argv[2] ?? 4174);
const siteOrigin = process.argv[3] ?? "http://localhost:4173";

// FakeRobot is TypeScript with extension-less imports: bundle it once into a temp module.
const tmp = mkdtempSync(path.join(os.tmpdir(), "fake-robot-"));
const bundle = path.join(tmp, "fake-robot.mjs");
await build({
  entryPoints: [path.join(root, "tests/core/connection/fake-robot.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: bundle,
  logLevel: "error",
});
const { FakeRobot } = await import(pathToFileURL(bundle).href);

// FakeRobot id "0000000000000000" -> short id 00000 (same robot as fake-serial.ts), but over Wi-Fi.
const fake = new FakeRobot({
  id: "0000000000000000",
  kind: "wifi",
  host: `127.0.0.1:${port}`,
  files: { "/main.py": "print('hello')\n" },
});
// What running /main.py does: print one line, then end.
fake.setProgram("/main.py", FakeRobot.programPrinting(["hello from the fake robot"], 10));

// Bootstrap page: the real template from page.py, bundle URL swapped for the local site.
const pageSrc = path.join(root, "robot/lib/xrpcode/page.py");
const py = [
  "import importlib.util, sys",
  "spec = importlib.util.spec_from_file_location('page', sys.argv[1])",
  "m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)",
  "m.BASE = sys.argv[2] + '/robot-page/v1/'",
  "sys.stdout.buffer.write(m.html('xrp-00000', '00000', '127.0.0.1'))",
].join("\n");
const page = spawnSync("python3", ["-I", "-c", py, pageSrc, siteOrigin]);
if (page.status !== 0) throw new Error(`could not render page.py: ${page.stderr}`);

let controller = null; // {client_id, since_ms} while a console socket is attached
const startedAt = Date.now();

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/xrp/status") {
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        id: fake.id,
        short_id: fake.shortId,
        name: "xrp-00000",
        model: "SparkFun XRP Controller with RP2350",
        firmware: "1.25.0-preview",
        xrplib: null,
        service: "test",
        wifi: { ssid: "test", ip: "127.0.0.1", rssi: -50 },
        controller,
        running: false,
        uptime_ms: Date.now() - startedAt,
      }),
    );
  } else if (url.pathname === "/__file") {
    // Test-only: the content of a file on the fake robot (not part of the robot's protocol).
    const data = fake.files.get(url.searchParams.get("path"));
    res.statusCode = data ? 200 : 404;
    res.end(data ? Buffer.from(data) : "");
  } else if (url.pathname === "/") {
    res.setHeader("Content-Type", "text/html");
    res.end(page.stdout);
  } else {
    res.statusCode = 404;
    res.end();
  }
});

// Console: binary frames are raw bytes both ways, the text frame "I" interrupts a program.
const wss = new WebSocketServer({ noServer: true });
server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname !== "/xrp/console") return socket.destroy();
  wss.handleUpgrade(req, socket, head, async (ws) => {
    if (controller && url.searchParams.get("takeover") !== "1") return ws.close(4001, "busy");
    controller = { client_id: url.searchParams.get("client"), since_ms: 0 };
    await fake.transport.open();
    const off = fake.transport.onData((d) => ws.readyState === ws.OPEN && ws.send(d));
    ws.on("message", (data, isBinary) => {
      if (isBinary) void fake.transport.write(new Uint8Array(data));
      else if (data.toString() === "I") void fake.transport.interrupt();
    });
    ws.on("close", () => {
      off();
      controller = null;
      void fake.transport.close();
    });
  });
});

server.listen(port, "127.0.0.1", () => console.log(`fake robot on http://127.0.0.1:${port}`));
