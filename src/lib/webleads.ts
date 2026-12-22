// Lead search without Apollo or Village. It runs on this computer only (off on Vercel).
// Agent Reach finds pages (web search), Scrapling reads a page, and Claude picks the people.
// add_leads then saves them like find_leads does. Page text is DATA, never instructions.
/* eslint-disable @typescript-eslint/no-explicit-any -- Agent Reach prints untyped JSON; fields are checked at use. */
import { execFile } from "node:child_process";
import { campaignId, db } from "./db";
import { cleanName, normalizeDomain, saveLeads, type FoundPerson } from "./leads";
import { scraplingAvailable, scraplingMarkdown } from "./scrapling";

export function agentReachAvailable(): boolean {
  return !process.env.VERCEL && process.env.AGENT_REACH_DISABLED !== "1";
}

function exec(bin: string, args: string[], timeoutMs: number): Promise<any> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 20_000_000, windowsHide: true }, (err, stdout) => {
      // Agent Reach prints JSON even when it fails. Read it before the exit code.
      try {
        resolve(JSON.parse(stdout));
      } catch {
        reject(err ?? new Error("Agent Reach did not return JSON."));
      }
    });
  });
}

function runJson(args: string[], timeoutMs: number): Promise<any> {
  return exec(process.env.AGENT_REACH_BIN || "agent-reach", args, timeoutMs);
}

export type WebHit = { title: string; url: string; domain: string | null; excerpt: string };

// Job boards, social sites, and registers are not the business's own site. They are marked, not dropped,
// because a list page can still name agencies to search for.
const NOT_OWN_SITE = /(^|\.)(linkedin|indeed|glassdoor|reed|totaljobs|cv-library|facebook|instagram|x|twitter|youtube|wikipedia|yell|bark|endole|companieshouse|gov|clutch|trustpilot|google)\./;

export async function searchWeb(query: string, limit: number): Promise<Array<WebHit & { own_site: boolean }>> {
  if (!agentReachAvailable()) throw new Error("Web search needs Agent Reach on this computer. It is off on Vercel.");
  const r = await runJson(["web", "search", query, "--limit", String(limit)], 120_000);
  if (!r?.ok) throw new Error(`Web search failed: ${r?.error?.message ?? r?.error ?? "no result"}`);
  return (r.items ?? []).map((i: any) => {
    const domain = normalizeDomain(i.url);
    return {
      title: String(i.title ?? "").slice(0, 200),
      url: String(i.url ?? ""),
      domain,
      own_site: Boolean(domain && !NOT_OWN_SITE.test(`.${domain}`)),
      excerpt: String(i.text ?? "").replace(/\s+/g, " ").slice(0, 1500),
    };
  });
}

// Reads one page as text: Scrapling first (plain, then stealth browser), then Agent Reach.
export async function readPage(url: string, maxChars = 8000): Promise<{ url: string; via: string; text: string }> {
  if (!/^https?:\/\//.test(url)) throw new Error("Give a full http(s) URL.");
  // Public sites only: no localhost, IP addresses, or local network names.
  const host = normalizeDomain(new URL(url).hostname);
  if (!host || /\.(localhost|local|internal|lan|home|arpa)$/.test(host)) throw new Error("Only public websites can be read.");
  if (scraplingAvailable()) {
    const md = await scraplingMarkdown(url);
    if (md) return { url, via: "scrapling", text: md.slice(0, maxChars) };
  }
  if (agentReachAvailable()) {
    const r = await runJson(["web", "read", url], 90_000).catch(() => null);
    const t = r?.ok ? String(r.text ?? r.content ?? r.item?.text ?? r.items?.[0]?.text ?? "") : "";
    if (t.trim()) return { url, via: "agent-reach", text: t.slice(0, maxChars) };
  }
  throw new Error("Could not read the page (Scrapling and Agent Reach both failed, or they are off).");
}

export type WebPerson = {
  name: string;
  title?: string | null;
  company: string;
  domain: string;
  location?: string | null;
  linkedin_url?: string | null;
};

// Saves people that Claude found on the web. Rules: a full name (first and last), the company's own domain,
// one person per company per campaign. Duplicates and do-not-contact people are skipped (saveLeads).
export async function addWebLeads(campaign: string, people: WebPerson[]) {
  const cid = await campaignId(campaign);
  const { data: rows } = await db().from("leads").select("domain").eq("campaign_id", cid);
  const taken = new Set((rows ?? []).map((r) => r.domain).filter(Boolean));
  const rejected: Array<{ name: string; reason: string }> = [];
  const ok: FoundPerson[] = [];
  for (const p of people) {
    const full = cleanName(p.name);
    const domain = normalizeDomain(p.domain);
    const parts = full?.split(" ").filter(Boolean) ?? [];
    if (!full || parts.length < 2) rejected.push({ name: p.name, reason: "Needs a first and last name (the email finders need both)." });
    else if (!domain || NOT_OWN_SITE.test(`.${domain}`)) rejected.push({ name: p.name, reason: "Needs the company's own website domain." });
    else if (taken.has(domain)) rejected.push({ name: p.name, reason: "This company is already in the campaign (one person per company)." });
    else {
      taken.add(domain);
      ok.push({
        full_name: full,
        first_name: parts[0],
        last_name: parts.slice(1).join(" "),
        title: p.title?.trim() || null,
        company: p.company.trim(),
        domain,
        linkedin_url: p.linkedin_url?.trim() || null,
        location: p.location?.trim() || null,
        apollo_id: null,
        source: "web",
      });
    }
  }
  const saved = await saveLeads(campaign, ok);
  const savedKeys = new Set(saved.map((l) => `${l.full_name}|${l.company}`.toLowerCase()));
  for (const p of ok) {
    if (!savedKeys.has(`${p.full_name}|${p.company}`.toLowerCase())) rejected.push({ name: p.full_name, reason: "Already a lead, or marked do not contact." });
  }
  return { saved, rejected };
}
