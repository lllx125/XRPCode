// Creates Web Workers whose script lives on another origin (issue #87;
// specs/coding-panel.md -> "xrpweb-url.ts").
//
// On the robot page the page origin is the robot (`http://<robot>`) while Monaco's and
// Pyright's worker scripts are served by the site. Browsers refuse `new Worker(<other origin>)`,
// but a same-origin `blob:` worker may `import` / `importScripts` a cross-origin script as long as
// that script is served with CORS (the site sends `Access-Control-Allow-Origin: *`).

/**
 * `new Worker(url, opts)`, falling back to a `blob:` shim when `url` is on another origin.
 * Module workers get `import "<url>";`, classic workers `importScripts("<url>");`.
 */
export function crossOriginWorker(url: URL | string, opts?: WorkerOptions): Worker {
  const target = new URL(String(url), window.location.href);
  if (target.origin === window.location.origin) return new Worker(target, opts);

  // JSON.stringify yields a safe JavaScript string literal for the URL.
  const literal = JSON.stringify(target.href);
  const source = opts?.type === "module" ? `import ${literal};` : `importScripts(${literal});`;
  const blobUrl = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  // The blob URL is deliberately NOT revoked (#110): Pyright's worker starts its background
  // analysis worker with `new Worker(self.location.toString())`, and here `self.location` is
  // this blob URL. Revoking it would silently disable all type checking. The cost is one tiny
  // blob kept alive per worker.
  return new Worker(blobUrl, opts);
}
