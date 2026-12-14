// Minimal static server for the SPA build (web/build/client): `vite preview` serves `dist/`
// and has no `__spa-fallback.html` fallback, so deep links like /robot/<slug>/code would 404.
// Usage: node tests/e2e/serve-static.mjs <port>
import { createReadStream, existsSync, statSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../web/build/client");
const port = Number(process.argv[2] ?? 4173);
const TYPES = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".zip": "application/zip", ".ttf": "font/ttf",
  ".woff": "font/woff", ".woff2": "font/woff2", ".glb": "model/gltf-binary", ".txt": "text/plain",
};

http
  .createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let file = path.join(dir, path.normalize(url));
    if (!file.startsWith(dir)) file = dir;
    // Prerendered folders (e.g. /docs/...) serve their index.html, so hydration is exercised.
    if (existsSync(file) && statSync(file).isDirectory()) file = path.join(file, "index.html");
    // Unknown paths fall back to the SPA shell.
    if (!existsSync(file)) file = path.join(dir, "__spa-fallback.html");
    // Same CORS header as web/vercel.json: the robot page (another origin) loads the bundle
    // chunks, workers, wasm and XRPWeb assets from here (issue #87).
    if (url.startsWith("/robot-page/") || url.startsWith("/xrpweb/") || url.startsWith("/firmware-loader/")) res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Content-Type", TYPES[path.extname(file)] ?? "application/octet-stream");
    createReadStream(file).pipe(res);
  })
  .listen(port, () => console.log(`serving ${dir} on ${port}`));
