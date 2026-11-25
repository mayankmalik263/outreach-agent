/* eslint-disable @typescript-eslint/no-explicit-any -- provider and Google JSON responses are untyped; fields are checked at use. */
import { env } from "./env";

const BASE = "https://api.firecrawl.dev/v2";

async function post(path: string, body: unknown): Promise<any> {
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
