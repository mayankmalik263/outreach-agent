// Reads a public website with plain requests: free, and it also works on Vercel.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { emailOfPerson, publishedEmails, siteSignals, staleSitemap } from "./signals";

const UA = "Mozilla/5.0 (compatible; OutreachAgent/1.0)";
const MAX_BYTES = 2_000_000;

export function isPublicIp(ip: string): boolean {
  const v4 = ip.toLowerCase().replace(/^::ffff:(?=\d+\.)/, "");
  if (isIP(v4) === 4) {
    const [a, b] = v4.split(".").map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b === 19)));
  }
  // Public IPv6 addresses start with 2 or 3.
  return isIP(v4) === 6 && /^[23]/.test(v4);
}

async function assertPublic(url: URL) {
  if (!/^https?:$/.test(url.protocol) || url.port) throw new Error("Only public websites can be read.");
  const addresses = await lookup(url.hostname, { all: true });
  if (!addresses.length || !addresses.every((a) => isPublicIp(a.address))) throw new Error("Only public websites can be read.");
}

// Returns the page text, or null. It checks each redirect, so a site cannot send the app to a private address.
export async function fetchPublic(start: string, timeoutMs = 12_000): Promise<string | null> {
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    let url = new URL(start);
    for (let hop = 0; hop < 5; hop++) {
      await assertPublic(url);
      const res = await fetch(url, { redirect: "manual", signal, headers: { "User-Agent": UA, Accept: "text/html,application/xml;q=0.9,*/*;q=0.8" } });
      const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
      if (next) {
        await res.body?.cancel();
        url = new URL(next, url);
        continue;
      }
      if (!res.ok || !res.body || !/text|xml|html/i.test(res.headers.get("content-type") ?? "text")) {
        await res.body?.cancel();
        return null;
      }
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        chunks.push(chunk);
        if ((size += chunk.length) > MAX_BYTES) break;
      }
      return Buffer.concat(chunks).toString("utf8");
    }
  } catch {
    // A site that does not answer gives no facts.
  }
  return null;
}

const home = async (domain: string) => (await fetchPublic(`https://${domain}/`)) ?? (await fetchPublic(`http://${domain}/`));

export type SiteCheck = { domain: string; loaded: boolean; signals: string[]; emails: string[] };

export async function checkSite(domain: string, extra: (html: string) => string[] = () => []): Promise<SiteCheck> {
  const [html, sitemap] = await Promise.all([home(domain), fetchPublic(`https://${domain}/sitemap.xml`)]);
  if (!html) return { domain, loaded: false, signals: [], emails: [] };
  const stale = sitemap ? staleSitemap(sitemap) : null;
  return { domain, loaded: true, signals: [...extra(html), ...siteSignals(html), ...(stale ? [stale] : [])], emails: publishedEmails(html, domain) };
}

// The address that the company prints for this person on its own site, before a paid lookup.
export async function publishedEmailFor(domain: string, first: string, last: string): Promise<string | null> {
  const pages = await Promise.all([home(domain), ...["/contact", "/about", "/team"].map((p) => fetchPublic(`https://${domain}${p}`))]);
  const emails = [...new Set(pages.flatMap((p) => (p ? publishedEmails(p, domain) : [])))];
  return emailOfPerson(emails, first, last);
}
