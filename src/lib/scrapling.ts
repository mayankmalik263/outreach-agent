// Local fallback scraper. It runs the Scrapling CLI (Python) when Firecrawl fails or a site blocks it.
// It works only on a computer that has Scrapling installed (the local MCP server). On Vercel it is off.
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

export function scraplingAvailable(): boolean {
  return !process.env.VERCEL && process.env.SCRAPLING_DISABLED !== "1";
}

function run(bin: string, args: string[], timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, windowsHide: true }, (err) => (err ? reject(err) : resolve()));
  });
}

export type ScraplingMode = "get" | "stealthy-fetch";
const TIMEOUT: Record<ScraplingMode, number> = { get: 30_000, "stealthy-fetch": 90_000 };

// Returns the page as markdown, or null. "get" is a plain request (fast); "stealthy-fetch" uses a stealth browser.
// Needs: pip install "scrapling[fetchers,rag]" and, for stealthy-fetch, "scrapling install".
export async function scraplingMarkdown(url: string, modes: ScraplingMode[] = ["get", "stealthy-fetch"]): Promise<string | null> {
  if (!scraplingAvailable() || !/^https?:\/\//.test(url)) return null;
  const bin = process.env.SCRAPLING_BIN || "scrapling";
  const dir = await mkdtemp(path.join(tmpdir(), "scrapling-"));
  const out = path.join(dir, "page.md");
  try {
    for (const mode of modes) {
      try {
        // --ai-targeted keeps only the main content and removes hidden text (prompt-injection guard).
        await run(bin, ["extract", mode, url, out, "--ai-targeted"], TIMEOUT[mode]);
        const md = await readFile(out, "utf8");
        if (md.trim().length > 200) return md;
      } catch {
        // Try the next mode.
      }
    }
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
