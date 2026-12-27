// The last check before an email leaves. Plain code, no AI. It runs when Mayank approves and again
// when the queue sends, so an edit in the dashboard or a new opt-out cannot slip through.
import { db } from "./db";
import { maybeSent } from "./stages";
import { hardErrors } from "./style";

const MAX_WORDS = 220;
const EMAIL = /^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i;
export const validEmail = (email: string) => EMAIL.test(email);
const FREE_MAIL = /^(gmail|googlemail|yahoo|hotmail|outlook|live|icloud|proton|protonmail|rediffmail|aol)\./i;

export function gateText(input: { sales: boolean; to: string | null; subject: string | null; body: string | null; followup?: boolean }): string[] {
  const { sales, to, subject, body, followup } = input;
  if (!to || !subject?.trim() || !body?.trim()) return ["The email address, the subject, or the body is missing."];
  const errors = hardErrors({ sales, body, subject, followup });
  if (!EMAIL.test(to)) errors.push(`"${to}" is not a valid email address.`);
  if (/[\r\n]/.test(subject)) errors.push("The subject has a line break.");
  if (/<\/?(a|b|p|div|br|img|span|html|table|strong|script)\b[^>]*>/i.test(body)) errors.push("The body has HTML. Use plain text.");
  const words = body.trim().split(/\s+/).length;
  if (words > MAX_WORDS) errors.push(`${words} words. The limit is ${MAX_WORDS}.`);
  return errors;
}

// ---- One person, one email ----------------------------------------------------------

// The same person can be in the sheet twice, for example with two LinkedIn pages. Returns the reason to stop, or null.
// An email that is approved also counts, except when the caller sends now.
export async function sameAddress(lead: { id: string; email: string | null }, approvedCounts: boolean): Promise<string | null> {
  if (!lead.email) return null;
  const { data, error } = await db().from("leads").select("id, status, sent_at, error").in("email", [...new Set([lead.email, lead.email.toLowerCase()])]).neq("id", lead.id);
  if (error) throw new Error(`Could not check for a double email: ${error.message}`);
  const rows = data ?? [];
  if (rows.some((l) => l.sent_at || maybeSent(l) || ["sending", "sent", "replied"].includes(l.status))) return `${lead.email} already got an email from you. This is the same person twice, so skip this one.`;
  if (approvedCounts && rows.some((l) => l.status === "approved")) return `Another email to ${lead.email} is already approved. This is the same person twice, so skip this one.`;
  return null;
}

// ---- Do-not-contact list ------------------------------------------------------------

export type Blocklist = { emails: Set<string>; domains: Set<string> };

// DO_NOT_CONTACT holds addresses and domains, for example "acme.com, jane@other.co.uk".
export function parseBlocklist(raw: string | undefined): Blocklist {
  const list: Blocklist = { emails: new Set(), domains: new Set() };
  for (const item of (raw ?? "").toLowerCase().split(/[\s,;]+/).filter(Boolean)) {
    if (item.includes("@") && !item.startsWith("@")) list.emails.add(item);
    else list.domains.add(item.replace(/^@/, "").replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0]);
  }
  return list;
}

// A "Do not contact" on one person also covers the company: most leads are small businesses.
export async function loadBlocklist(): Promise<Blocklist> {
  const list = parseBlocklist(process.env.DO_NOT_CONTACT);
  const { data, error } = await db().from("leads").select("email, domain").eq("status", "do_not_contact").limit(5000);
  if (error) throw new Error(`Could not read the do-not-contact list: ${error.message}`);
  for (const l of data ?? []) {
    if (l.email) list.emails.add(String(l.email).toLowerCase());
    for (const d of [l.domain, l.email ? String(l.email).split("@")[1] : null]) {
      if (d && !FREE_MAIL.test(d)) list.domains.add(String(d).toLowerCase());
    }
  }
  return list;
}

// Returns the matching entry, or null. A domain also covers its subdomains, but never a longer name ("notacme.com").
export function blockedBy(list: Blocklist, email: string | null, domain: string | null): string | null {
  const address = email?.toLowerCase() ?? "";
  if (address) {
    const plain = address.replace(/\+[^@]*@/, "@");
    if (list.emails.has(address)) return address;
    if (list.emails.has(plain)) return plain;
  }
  for (const host of [address.split("@")[1], domain?.toLowerCase()]) {
    if (!host) continue;
    const labels = host.split(".");
    for (let i = 0; i < labels.length - 1; i++) {
      const d = labels.slice(i).join(".");
      if (list.domains.has(d)) return d;
    }
  }
  return null;
}
