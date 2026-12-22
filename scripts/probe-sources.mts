// Phase 0 check: tests each evidence source on real businesses and prints the credits used.
// Run: npx tsx scripts/probe-sources.mts "<maps query>" [domain ...]
// Example: npx tsx scripts/probe-sources.mts "recruitment agency Manchester" example.com
/* eslint-disable @typescript-eslint/no-explicit-any -- provider responses are untyped. */
import { config } from "dotenv";
import { alexandria, mapSite, scrapePage } from "../src/lib/firecrawl";

config({ path: ".env.local", quiet: true });

async function credits(): Promise<number | null> {
  const res = await fetch("https://api.firecrawl.dev/v2/team/credit-usage", {
    headers: { Authorization: `Bearer ${process.env.FIRECRAWL_API_KEY}` },
  });
  const json: any = await res.json().catch(() => null);
  return json?.data?.remainingCredits ?? json?.data?.remaining_credits ?? null;
}

async function step<T>(label: string, fn: () => Promise<T>): Promise<T | null> {
  const before = await credits();
  const t = Date.now();
  try {
    const out = await fn();
    const after = await credits();
    const used = before !== null && after !== null ? before - after : "?";
    console.log(`\n## ${label}  (${((Date.now() - t) / 1000).toFixed(1)} s, credits used: ${used})`);
    return out;
  } catch (e) {
    console.log(`\n## ${label}  FAILED: ${String(e).slice(0, 300)}`);
    return null;
  }
}

const [query = "recruitment agency Manchester", ...extra] = process.argv.slice(2);
console.log(`Credits left at start: ${await credits()}`);

const places: any = await step(`maps search: ${query}`, () =>
  alexandria("firecrawl-maps", "businesses/search", { query, limit: 5, include_opening_hours: false }),
);
const rows = (places?.places ?? places?.data ?? places?.results ?? []) as any[];
for (const p of rows) console.log(`- ${p.name} | ${p.website ?? "no site"} | ${p.rating} (${p.review_count ?? p.reviews_count}) | ${p.feature_id}`);

const domains = [
  ...rows.map((p) => p.website).filter(Boolean).slice(0, 2).map((w: string) => new URL(w).hostname.replace(/^www\./, "")),
  ...extra,
];

for (const domain of domains) {
  const links = await step(`map ${domain}`, () => mapSite(domain));
  if (links) {
    console.log(`${links.length} URLs. Useful:`);
    links
      .filter((l) => /career|job|vacanc|contact|pricing|price|service|book|order|faq|about|client|candidate|upload|cv/i.test(l.url))
      .slice(0, 12)
      .forEach((l) => console.log(`  ${l.url}`));
  }
  const home = await step(`scrape home ${domain} (markdown + rawHtml)`, () => scrapePage(`https://${domain}`, { rawHtml: true }));
  if (home) console.log(`markdown ${home.markdown.length} chars, html ${home.rawHtml?.length ?? 0} chars`);
  const jobs: any = await step(`theirstack jobs ${domain}`, () =>
    alexandria("theirstack", "jobs/search", { company_domain_or: [domain], posted_at_max_age_days: 120, limit: 3 }),
  );
  const list = (jobs?.data ?? jobs?.jobs ?? []) as any[];
  console.log(`${list.length} jobs`);
  for (const j of list) console.log(`  - ${j.job_title} | ${String(j.description ?? "").slice(0, 160).replace(/\s+/g, " ")}`);
}

const fid = rows.find((p) => p.feature_id)?.feature_id;
if (fid) {
  const reviews: any = await step(`maps reviews ${fid}`, () =>
    alexandria("firecrawl-maps", "businesses/reviews", { feature_id: fid, count: 10, sort: "lowest" }),
  );
  for (const r of (reviews?.reviews ?? []) as any[]) console.log(`  - ${r.rating}★ ${String(r.text ?? "").slice(0, 160).replace(/\s+/g, " ")}`);
}
console.log(`\nCredits left at end: ${await credits()}`);
