// Fetches the XRPCode documentation from the website (the site is static, so
// search runs locally over `/docs-index.json`).

const DEFAULT_BASE = "https://xrpcode.cornellcuprobotics.com";
const CACHE_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 10_000;

export interface DocsSearchResult {
  title: string;
  url: string;
  snippet: string;
}

/** One entry of `/docs-index.json`. */
interface IndexEntry {
  title: string;
  description?: string;
  url: string;
  headings: string[];
  text: string;
}

export class DocsClient {
  private readonly cache = new Map<string, { at: number; text: string }>();

  constructor(
    private readonly base: string = DEFAULT_BASE,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  /** `GET url` as text, cached for 10 minutes. */
  private async get(url: string): Promise<string> {
    const hit = this.cache.get(url);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.text;
    const res = await this.fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`The documentation server answered HTTP ${res.status} for ${url}`);
    const text = await res.text();
    this.cache.set(url, { at: Date.now(), text });
    return text;
  }

  /** `/llms.txt`: the list of documentation pages. */
  index(): Promise<string> {
    return this.get(this.base + "/llms.txt");
  }

  /**
   * Markdown of one page. Accepts `connection/index`, `/docs/connection`,
   * `/docs/connection.md` or a full URL on the site.
   */
  read(path: string): Promise<string> {
    let p = path.trim();
    if (/^https?:\/\//i.test(p)) {
      const u = new URL(p);
      if (u.origin !== new URL(this.base).origin) throw new Error("Only pages of the XRPCode website can be read");
      p = u.pathname;
    }
    p = p.replace(/#.*$/, "").replace(/^\/+/, "").replace(/^docs\//, "").replace(/\.md$/, "");
    return this.get(`${this.base}/docs/${p}.md`);
  }

  /** Scores pages by word hits: 5 per title hit, 3 per heading hit, 1 per text hit. */
  async search(query: string, limit = 8): Promise<DocsSearchResult[]> {
    const entries = JSON.parse(await this.get(this.base + "/docs-index.json")) as IndexEntry[];
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const scored: { entry: IndexEntry; score: number }[] = [];
    for (const entry of entries) {
      const title = entry.title.toLowerCase();
      const headings = entry.headings.join("\n").toLowerCase();
      const text = entry.text.toLowerCase();
      let score = 0;
      for (const w of words) score += 5 * count(title, w) + 3 * count(headings, w) + count(text, w);
      if (score > 0) scored.push({ entry, score });
    }
    scored.sort((a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title));
    return scored.slice(0, limit).map(({ entry }) => ({
      title: entry.title,
      url: entry.url,
      snippet: snippet(entry.text, words),
    }));
  }
}

/** Number of (possibly overlapping-free) occurrences of `word` in `haystack`. */
function count(haystack: string, word: string): number {
  let n = 0;
  for (let i = haystack.indexOf(word); i >= 0; i = haystack.indexOf(word, i + word.length)) n++;
  return n;
}

/** Up to 200 characters of `text` around the first hit of the first word that occurs. */
function snippet(text: string, words: string[]): string {
  const flat = text.replace(/\s+/g, " ");
  const lower = flat.toLowerCase();
  for (const w of words) {
    const at = lower.indexOf(w);
    if (at < 0) continue;
    const start = Math.max(0, at - 80);
    return flat.slice(start, start + 200).trim();
  }
  return flat.slice(0, 200).trim();
}
