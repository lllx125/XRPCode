import { readFileSync } from "node:fs";
import path from "node:path";
import { match } from "path-to-regexp";
import type { Connect, Plugin } from "vite";

export interface VercelRedirect { source: string; destination: string; permanent?: boolean; statusCode?: number }
export interface VercelRewrite { source: string; destination: string }
export interface VercelHeaders { source: string; headers: { key: string; value: string }[] }

/** Result of matching one path against a list of `source` rules. */
export interface RuleMatch<T> {
  rule: T;
  /** Captured groups, as `$1`, `$2`, ... substitution values. */
  groups: string[];
}

// vercel.json sources are regular-expression-flavoured (`/docs/(.*)\\.md`), not
// path-to-regexp v9 syntax, so each source is compiled to a RegExp: `(...)` groups
// are kept, everything else is literal. path-to-regexp `match` is used for plain
// `:name` / `*` sources.
function compile(source: string): RegExp | null {
  const looksRegex = /[()\\]/.test(source);
  if (!looksRegex) return null;
  return new RegExp("^" + source + "$");
}

/** First rule whose `source` matches `urlPath`, with its captured groups. */
export function matchVercelRule<T extends { source: string }>(
  rules: T[] | undefined,
  urlPath: string,
): RuleMatch<T> | null {
  for (const rule of rules ?? []) {
    const re = compile(rule.source);
    if (re) {
      const m = re.exec(urlPath);
      if (m) return { rule, groups: m.slice(1) };
    } else {
      const m = match(rule.source)(urlPath);
      if (m) {
        const groups = Object.values(m.params).map((v) => (Array.isArray(v) ? v.join("/") : String(v)));
        return { rule, groups };
      }
    }
  }
  return null;
}

/** All header rules that match (Vercel applies every matching entry). */
export function matchVercelHeaders(rules: VercelHeaders[] | undefined, urlPath: string) {
  return (rules ?? []).filter((r) => matchVercelRule([r], urlPath));
}

/** Replace `$1`, `$2`, ... in a destination with captured groups. */
export function fillDestination(destination: string, groups: string[]): string {
  return destination.replace(/\$(\d+)/g, (_, i) => groups[Number(i) - 1] ?? "");
}

interface VercelConfig {
  redirects?: VercelRedirect[];
  rewrites?: VercelRewrite[];
  headers?: VercelHeaders[];
}

/**
 * Vite plugin that applies web/vercel.json in `vite dev` / `vite preview`, so local
 * behaviour matches Vercel. The SPA fallback rewrite is skipped (Vite already does it).
 */
export function vercelDev(): Plugin {
  const load = (root: string): VercelConfig => {
    try {
      return JSON.parse(readFileSync(path.join(root, "vercel.json"), "utf8"));
    } catch {
      return {};
    }
  };

  const makeMiddleware = (root: string): Connect.NextHandleFunction => (req, res, next) => {
    const config = load(root);
    const url = new URL(req.url ?? "/", "http://localhost");

    for (const r of matchVercelHeaders(config.headers, url.pathname)) {
      for (const h of r.headers) res.setHeader(h.key, h.value);
    }

    const redirect = matchVercelRule(config.redirects, url.pathname);
    if (redirect) {
      res.statusCode = redirect.rule.statusCode ?? (redirect.rule.permanent ? 308 : 302);
      res.setHeader("Location", fillDestination(redirect.rule.destination, redirect.groups));
      res.end();
      return;
    }

    // Rewrites other than the catch-all SPA fallback.
    const rewrites = (config.rewrites ?? []).filter((r) => r.destination !== "/__spa-fallback.html");
    const rewrite = matchVercelRule(rewrites, url.pathname);
    if (rewrite) {
      req.url = fillDestination(rewrite.rule.destination, rewrite.groups) + url.search;
    }
    next();
  };

  return {
    name: "xrpcode-vercel-dev",
    configureServer(server) {
      server.middlewares.use(makeMiddleware(server.config.root));
    },
    configurePreviewServer(server) {
      server.middlewares.use(makeMiddleware(server.config.root));
    },
  };
}
