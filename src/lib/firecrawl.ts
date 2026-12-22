/* eslint-disable @typescript-eslint/no-explicit-any -- provider and Google JSON responses are untyped; fields are checked at use. */
import { env } from "./env";

const BASE = "https://api.firecrawl.dev/v2";

// The Firecrawl plan allows about 10 requests per minute. Run at most 2 at a time,
// and wait and retry when Firecrawl answers 429 (rate limit).
const MAX_PARALLEL = 2;
let active = 0;
const waiting: Array<() => void> = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function limited<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= MAX_PARALLEL) await new Promise<void>((r) => waiting.push(r));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

async function post(path: string, body: unknown): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await limited(() => postOnce(path, body));
    } catch (e) {
      if (!(e instanceof RateLimitError) || attempt >= 3) throw e;
      await sleep([8_000, 20_000, 40_000][attempt]);
    }
  }
}

class RateLimitError extends Error {}

async function postOnce(path: string, body: unknown): Promise<any> {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env("FIRECRAWL_API_KEY")}`,
      "Content-Type": "application/json",
      "x-request-id": crypto.randomUUID(),
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (res.status === 429) throw new RateLimitError(`Firecrawl ${path} rate limit (429): ${text.slice(0, 200)}`);
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Firecrawl ${path} returned non-JSON (${res.status}): ${text.slice(0, 300)}`);
  }
  if (!res.ok || json?.success === false) {
    throw new Error(`Firecrawl ${path} failed (${res.status}): ${JSON.stringify(json).slice(0, 500)}`);
  }
  return json;
}

// Runs one Alexandria provider capability (for example village people/search)
// and returns the provider's data object.
export async function alexandria(
  provider: string,
  capability: string,
  options: Record<string, unknown>,
): Promise<any> {
  const json = await post("/scrape", { alexandria: { provider, capability, options } });
  const results = json?.data?.alexandria ?? json?.alexandria;
  const entry = Array.isArray(results) ? results[0] : results;
  if (!entry) throw new Error(`${provider} ${capability}: empty response`);
  if (entry.error) {
    throw new Error(`${provider} ${capability}: ${JSON.stringify(entry.error).slice(0, 300)}`);
  }
  return entry.data ?? entry;
}

export type MappedLink = { url: string; title: string | null };

// Lists the URLs of a site (from its sitemap and links). About 1 credit.
export async function mapSite(domain: string, limit = 200): Promise<MappedLink[]> {
  const json = await post("/map", { url: `https://${domain}`, limit, includeSubdomains: false });
  const links = (json?.links ?? json?.data?.links ?? []) as any[];
  return links
    .map((l) => (typeof l === "string" ? { url: l, title: null } : { url: String(l?.url ?? ""), title: l?.title ?? null }))
    .filter((l) => /^https?:\/\//.test(l.url));
}

export type ScrapedPage = { url: string; title: string | null; markdown: string; rawHtml: string | null; status: number | null };

// Scrapes one page as markdown (and raw HTML when asked). About 1 credit.
export async function scrapePage(url: string, opts: { rawHtml?: boolean } = {}): Promise<ScrapedPage | null> {
  const json = await post("/scrape", {
    url,
    formats: opts.rawHtml ? ["markdown", "rawHtml"] : ["markdown"],
    onlyMainContent: !opts.rawHtml,
    timeout: 30000,
  });
  const data = json?.data ?? {};
  const status = typeof data?.metadata?.statusCode === "number" ? data.metadata.statusCode : null;
  if (status !== null && status >= 400) return null;
  const markdown = typeof data.markdown === "string" ? data.markdown : "";
  if (!markdown.trim()) return null;
  return {
    url: data?.metadata?.sourceURL ?? url,
    title: data?.metadata?.title ?? null,
    markdown,
    rawHtml: typeof data.rawHtml === "string" ? data.rawHtml : null,
    status,
  };
}

// Returns a short summary of a company's home page, or null when the site does not load.
export async function summarizeSite(domain: string): Promise<string | null> {
  const json = await post("/scrape", {
    url: `https://${domain}`,
    formats: ["summary"],
    onlyMainContent: true,
  });
  const status = json?.data?.metadata?.statusCode;
  if (typeof status === "number" && status >= 400) return null;
  const summary = json?.data?.summary;
  return typeof summary === "string" && summary.trim() ? summary.trim() : null;
}
