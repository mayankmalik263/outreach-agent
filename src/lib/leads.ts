/* eslint-disable @typescript-eslint/no-explicit-any -- provider and Google JSON responses are untyped; fields are checked at use. */
import { alexandria, summarizeSite } from "./firecrawl";
import { blockedBy, loadBlocklist, sameAddress } from "./gate";
import { publishedEmailFor } from "./sitecheck";
import { record } from "./tracker";
import { campaignId, db, getLead, LOCKED, updateLead, type Lead } from "./db";

export type FoundPerson = {
  full_name: string;
  first_name: string | null;
  last_name: string | null;
  title: string | null;
  company: string | null;
  domain: string | null;
  linkedin_url: string | null;
  location: string | null;
  apollo_id: string | null;
  source: string;
};

const FREE_MAIL = /@(gmail|yahoo|hotmail|outlook|live|icloud|proton|rediffmail)\./i;

export function normalizeDomain(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const host = value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split(/[/?#]/)[0];
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) ? host : null;
}

// Provider records differ in shape. This finds the first domain-like value
// under any key that looks like "domain" or "website".
function findDomain(obj: unknown, depth = 0): string | null {
  if (!obj || typeof obj !== "object" || depth > 4) return null;
  for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
    if (/domain|website/i.test(key) && !/email/i.test(key)) {
      const d = normalizeDomain(value);
      if (d && !d.includes("linkedin.com")) return d;
    }
  }
  for (const value of Object.values(obj as Record<string, unknown>)) {
    const d = findDomain(value, depth + 1);
    if (d) return d;
  }
  return null;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

// "Jane Doe 🛡 CRT CTM" → "Jane Doe"; "John Smith, MBA" → "John Smith".
// Cuts the name at the first emoji, comma, pipe, bracket, or other symbol.
export function cleanName(name: string | null): string | null {
  if (!name) return null;
  const cut = name.split(/[^\p{L}\p{M}\s.'’-]/u)[0].replace(/\s+/g, " ").trim();
  return cut.length >= 2 ? cut : name.trim();
}

function fromVillage(r: any): FoundPerson | null {
  const full = cleanName(str(r.full_name) ?? [str(r.first_name), str(r.last_name)].filter(Boolean).join(" "));
  if (!full) return null;
  const work = r.work_relevant ?? {};
  const loc = r.location;
  return {
    full_name: full,
    first_name: cleanName(str(r.first_name)),
    last_name: cleanName(str(r.last_name)),
    title: str(work.title) ?? str(work.position) ?? str(r.headline),
    company: str(work.company_name) ?? str(work.company?.name) ?? str(work.company),
    domain: findDomain(work) ?? findDomain(r),
    linkedin_url: str(r.linkedin_url),
    location: typeof loc === "string" ? loc : str(loc?.name) ?? str(loc?.city) ?? str(loc?.country),
    apollo_id: null,
    source: "village",
  };
}

function fromApollo(r: any): FoundPerson | null {
  const first = str(r.first_name);
  if (!first) return null;
  const org = r.organization ?? {};
  return {
    full_name: [first, str(r.last_name)].filter(Boolean).join(" "),
    first_name: first,
    last_name: null, // Apollo search masks the surname. people/match reveals it.
    title: str(r.title),
    company: str(org.name),
    domain: normalizeDomain(org.primary_domain) ?? normalizeDomain(org.website_url) ?? findDomain(org),
    linkedin_url: str(r.linkedin_url),
    location: str(r.city) ?? str(r.country),
    apollo_id: str(r.id),
    source: "apollo",
  };
}

// Step 1: find people from a plain-language prompt.
// Village (through Firecrawl) goes first. Apollo people search (free, through Firecrawl) is the fallback.
export async function searchPeople(prompt: string, limit: number): Promise<FoundPerson[]> {
  const errors: string[] = [];
  try {
    const data = await alexandria("village", "people/search", { prompt, limit });
    const rows = (Array.isArray(data) ? data : data?.data ?? []) as any[];
    const people = rows.map(fromVillage).filter((p): p is FoundPerson => p !== null);
    if (people.length) return people;
  } catch (e) {
    errors.push(String(e));
  }
  try {
    const data = await alexandria("apollo", "people/search", {
      q_keywords: prompt,
      person_titles: ["Founder", "Co-Founder", "CEO", "Owner", "Managing Director"],
      per_page: Math.min(limit, 100),
    });
    const rows = (data?.people ?? []) as any[];
    const people = rows.filter((r) => r.has_email !== false).map(fromApollo);
    const found = people.filter((p): p is FoundPerson => p !== null);
    if (found.length) return found;
  } catch (e) {
    errors.push(String(e));
  }
  // The first search found nobody, and the second one needs a click from Mayank. That is not a fault of the search text.
  if (errors.some((e) => e.includes("THIRD_PARTY_DATA_TERMS_REQUIRED"))) {
    throw new Error("The first people search gave no people. The backup search (Apollo) is off until Mayank accepts its terms at https://www.firecrawl.dev/app/alexandria/apollo. Do not call find_leads with the same request again. Use search_web, read_page and add_leads, and tell Mayank about the terms in one short line.");
  }
  if (errors.length) throw new Error(`Lead search failed: ${errors.join(" | ")}`);
  return [];
}

// Saves new people as leads. Skips anyone already in this campaign,
// and any person or company on the do-not-contact list.
export async function saveLeads(campaign: string, people: FoundPerson[]): Promise<Lead[]> {
  const cid = await campaignId(campaign);
  const { data: existing } = await db()
    .from("leads")
    .select("linkedin_url, full_name, company, campaign_id, status");
  const seen = new Set(
    (existing ?? [])
      .filter((l) => l.campaign_id === cid || l.status === "do_not_contact")
      .flatMap((l) => [l.linkedin_url, `${l.full_name}|${l.company}`.toLowerCase()])
      .filter(Boolean),
  );
  const blocklist = await loadBlocklist();
  const fresh = people.filter((p) => {
    const keys = [p.linkedin_url, `${p.full_name}|${p.company}`.toLowerCase()].filter(Boolean);
    if (blockedBy(blocklist, null, p.domain) || keys.some((k) => seen.has(k))) return false;
    keys.forEach((k) => seen.add(k)); // One search can return the same person twice.
    return true;
  });
  if (!fresh.length) return [];
  const { data, error } = await db()
    .from("leads")
    .insert(fresh.map((p) => ({ ...p, campaign_id: cid, status: "new" })))
    .select("*");
  if (error) throw new Error(`Could not save leads: ${error.message}`);
  for (const l of data as Lead[]) record({ table: "leads", id: l.id, before: null, after: { status: l.status } });
  return data as Lead[];
}

function sameCompany(email: string, domain: string | null): boolean {
  if (!domain || FREE_MAIL.test(email)) return false;
  const host = email.split("@")[1]?.toLowerCase() ?? "";
  return host === domain || host.endsWith(`.${domain}`) || domain.endsWith(`.${host}`);
}

// Step 2: find a work email. First the address that the company prints for this person on its own site (free),
// then the verified lookups, cheapest first. It stops at the first hit.
async function emailWaterfall(lead: Lead): Promise<{ email: string; source: string; patch: Partial<Lead> } | null> {
  const tries: Array<() => Promise<{ email: string; source: string; patch: Partial<Lead> } | null>> = [];
  const first = lead.first_name ?? lead.full_name.split(" ")[0];
  const last = lead.last_name ?? lead.full_name.split(" ").slice(1).join(" ");

  if (lead.domain && first && last) {
    tries.push(async () => {
      const email = await publishedEmailFor(lead.domain!, first, last);
      return email ? { email, source: "website", patch: {} } : null;
    });
    tries.push(async () => {
      const d = await alexandria("quickenrich", "people/email-find", {
        company_url: lead.domain,
        first_name: first,
        last_name: last,
      });
      const rec = Array.isArray(d?.data) ? d.data[0] : d?.data ?? d;
      const email = str(rec?.email);
      return email && email !== "N/A" && sameCompany(email, lead.domain)
        ? { email, source: "quickenrich", patch: {} }
        : null;
    });
    tries.push(async () => {
      const d = await alexandria("enrow", "people/email-find", {
        fullname: `${first} ${last}`,
        company_domain: lead.domain,
      });
      const email = str(d?.email);
      return email && d?.qualification === "valid" && sameCompany(email, lead.domain)
        ? { email, source: "enrow", patch: {} }
        : null;
    });
  }
  // Apollo match costs more, so it runs last. It also reveals the full name for Apollo leads.
  if (lead.apollo_id || (lead.domain && lead.full_name)) {
    tries.push(async () => {
      const options = lead.apollo_id ? { id: lead.apollo_id } : { name: lead.full_name, domain: lead.domain };
      const d = await alexandria("apollo", "people/match", options);
      const p = d?.person;
      const email = str(p?.email);
      const domain = lead.domain ?? normalizeDomain(p?.organization?.primary_domain);
      if (!email || !sameCompany(email, domain)) return null;
      return {
        email,
        source: "apollo",
        patch: {
          full_name: str(p?.name) ?? lead.full_name,
          last_name: str(p?.last_name) ?? lead.last_name,
          domain,
        },
      };
    });
  }
  for (const attempt of tries) {
    try {
      const hit = await attempt();
      if (hit) return hit;
    } catch {
      // A provider error counts as a miss. The next provider runs.
    }
  }
  return null;
}

export async function findEmail(leadId: string): Promise<Lead> {
  const lead = await getLead(leadId);
  if (lead.email || LOCKED.includes(lead.status)) return lead;
  const hit = await emailWaterfall(lead);
  if (hit) hit.email = hit.email.toLowerCase(); // The check for double emails compares the text.
  if (!hit) {
    await updateLead(leadId, { status: "no_email" });
    return getLead(leadId);
  }
  const blocked = blockedBy(await loadBlocklist(), hit.email, lead.domain);
  const stop = blocked ? `On the do-not-contact list: ${blocked}` : await sameAddress({ id: leadId, email: hit.email }, true);
  await updateLead(leadId, {
    ...hit.patch,
    email: hit.email,
    email_source: hit.source,
    ...(stop ? { status: "skipped", error: stop } : { status: "ready" }),
  });
  return getLead(leadId);
}

// Step 3: one short summary of the company website, used to personalize the email.
export async function researchCompany(leadId: string): Promise<Lead> {
  const lead = await getLead(leadId);
  if (!lead.domain) throw new Error("This lead has no company domain.");
  const summary = await summarizeSite(lead.domain);
  if (!summary && LOCKED.includes(lead.status)) throw new Error("Company website did not load.");
  if (!summary) {
    await updateLead(leadId, { status: "skipped", error: "Company website did not load." });
  } else {
    await updateLead(leadId, { research: summary });
  }
  return getLead(leadId);
}
