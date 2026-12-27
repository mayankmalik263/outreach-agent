// Free website signals: facts that plain code can read from the page HTML. No AI and no credits.
// Each line is saved as a source, so an email can quote it. Say only what was seen, and where.
// A signal is a reason to look closer. Mayank or Claude still checks the page before an email states it.

const year = () => new Date().getFullYear();
const plain = (html: string) =>
  html.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ").replace(/&copy;|&#169;/g, "©").replace(/&amp;/g, "&").replace(/\s+/g, " ");

export function siteSignals(html: string): string[] {
  const out: string[] = [];
  if (/googleadservices\.com|google_conversion_id|gtag\/js\?id=AW-|['"]AW-\d{6,}/i.test(html)) out.push("Google Ads tracking tag on the home page (they pay for ads, or did)");
  if (/connect\.facebook\.net\/[^"']*fbevents|fbq\s*\(/i.test(html)) out.push("Meta (Facebook) ads pixel on the home page");
  if (!/<meta[^>]+name=["']?viewport/i.test(html)) out.push("No mobile viewport tag on the home page (the site may not fit a phone screen)");
  if (!/application\/ld\+json|itemtype=["']https?:\/\/schema\.org/i.test(html)) out.push("No schema.org structured data found on the home page");
  const board = html.match(/(boards\.greenhouse\.io|jobs\.lever\.co|jobs\.ashbyhq\.com|apply\.workable\.com)\/[\w-]+/i);
  if (board) out.push(`Links to a public job board: ${board[0]}`);

  const text = plain(html);
  const years = [...text.matchAll(/(?:©|\(c\)|copyright)[^.]{0,40}?((?:19|20)\d{2})(?:\s*[-–—]\s*((?:19|20)\d{2}))?/gi)].map((m) => Number(m[2] ?? m[1]));
  if (years.length && Math.max(...years) < year() - 1) out.push(`Footer copyright year is ${Math.max(...years)} on the home page`);
  const credit = text.match(/\b(?:web\s?site|site|web)?\s*(?:designed|developed|built)(?:\s*(?:&|and)\s*(?:designed|developed|built|maintained|hosted))?\s+by\s*:?\s+([A-Z][\w&.' -]{2,40}?)(?=\s*(?:[|©.,]|$|\s{2}|All rights|Copyright|Privacy))/);
  if (credit) out.push(`Footer credit on the home page: built by ${credit[1].trim()}`);
  return out;
}

// The newest <lastmod> date in a sitemap, when it is older than a year.
export function staleSitemap(xml: string, now = new Date()): string | null {
  const dates = [...xml.matchAll(/<lastmod>\s*([^<]+?)\s*<\/lastmod>/gi)].map((m) => Date.parse(m[1])).filter((t) => !Number.isNaN(t));
  if (!dates.length) return null;
  const newest = new Date(Math.max(...dates));
  return now.getTime() - newest.getTime() > 365 * 86_400_000 ? `Newest page date in the sitemap is ${newest.toISOString().slice(0, 10)}` : null;
}

// ---- Email addresses that a site publishes ---------------------------------------------

// Cloudflare hides addresses as hex: the first byte is the key for the others.
function decodeCloudflare(hex: string): string {
  const key = parseInt(hex.slice(0, 2), 16);
  let out = "";
  for (let i = 2; i + 1 < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
  return out;
}

export function publishedEmails(html: string, domain: string): string[] {
  const hidden = [...html.matchAll(/(?:data-cfemail=["']|\/cdn-cgi\/l\/email-protection#)([0-9a-f]{8,})/gi)].map((m) => decodeCloudflare(m[1]));
  const text = `${html.replace(/&#64;|&commat;|%40/gi, "@")} ${hidden.join(" ")}`.replace(/\s*[[(]\s*at\s*[\])]\s*/gi, "@").replace(/\s*[[(]\s*dot\s*[\])]\s*/gi, ".");
  const found = text.match(/[a-z0-9._+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi) ?? [];
  return [...new Set(found.map((e) => e.toLowerCase().replace(/^\.+|\.+$/g, "")))].filter((e) => {
    const host = e.split("@")[1];
    return host === domain || host.endsWith(`.${domain}`);
  });
}

const letters = (s: string) => s.normalize("NFD").replace(/[^a-z]/gi, "").toLowerCase();

// The published address that belongs to this person. It never guesses: a general address
// (info@, office@) or an address of another person gives null.
export function emailOfPerson(emails: string[], first: string, last: string): string | null {
  const [f, l] = [letters(first), letters(last)];
  if (f.length < 2 || l.length < 2) return null;
  const full = [f + l, l + f, f[0] + l, f + l[0]];
  const byFull = emails.filter((e) => full.includes(letters(e.split("@")[0])));
  if (byFull.length) return byFull.length === 1 ? byFull[0] : null;
  const byFirst = emails.filter((e) => e.split("@")[0] === f);
  return byFirst.length === 1 ? byFirst[0] : null;
}
