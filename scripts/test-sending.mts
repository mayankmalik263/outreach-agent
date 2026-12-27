// Tests the send window, the gate, the do-not-contact list, the bounce stop, the queue, and the site signals.
// It uses a fake database and a fake Gmail. It never reads .env.local and never sends an email.
// Run: npx tsx scripts/test-sending.mts
/* eslint-disable @typescript-eslint/no-explicit-any -- test rows are plain objects. */
import { FAKE_URL, google, installFakes, type Tables } from "./lib/fake-db";

Object.assign(process.env, {
  SUPABASE_URL: FAKE_URL, SUPABASE_SERVICE_ROLE_KEY: "fake", GOOGLE_CLIENT_ID: "fake", GOOGLE_CLIENT_SECRET: "fake",
  APP_TZ: "Asia/Kolkata", DAILY_CAP: "10", SENDER_NAME: "Test", APP_URL: "http://localhost:3001", DO_NOT_CONTACT: "", RAMP_START: "", SEND_WINDOW: "",
});
const { recipientZone, windowOpen, nextOpen } = await import("../src/lib/window");
const { gateText, parseBlocklist, blockedBy } = await import("../src/lib/gate");
const { siteSignals, staleSitemap, publishedEmails, emailOfPerson } = await import("../src/lib/signals");
const { isPublicIp } = await import("../src/lib/sitecheck");
const { parseBusinesses } = await import("../src/lib/businesses");
const { dailyCap } = await import("../src/lib/env");
const { removeLeads, restoreLeads } = await import("../src/lib/removed");
const { gmailExpired, saveGmail, signIn, signInUrl } = await import("../src/lib/gmail");
const { pauseReason, processQueue, queueStatus, setPaused } = await import("../src/lib/sender");

let failed = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`);
}

// ---- Send window
const zones: Array<[string | null, string | null, string]> = [
  ["Pune, Maharashtra, India", null, "Asia/Kolkata"],
  ["Pune, IN", null, "Asia/Kolkata"],
  ["Indianapolis, IN, USA", null, "America/Indiana/Indianapolis"],
  ["Manchester, England, United Kingdom", null, "Europe/London"],
  ["San Jose, CA, United States", null, "America/Los_Angeles"],
  ["Austin, TX", null, "America/Chicago"],
  ["Atlanta, Georgia", null, "America/New_York"],
  ["Perth, WA, Australia", null, "Australia/Perth"],
  ["Seattle, WA", null, "America/Los_Angeles"],
  ["Victoria, British Columbia, Canada", null, "America/Vancouver"],
  ["Dubai", null, "Asia/Dubai"],
  [null, "agency.co.uk", "Europe/London"],
  [null, "startup.ai", "Asia/Kolkata"],
];
for (const [loc, dom, zone] of zones) check(`zone of ${loc ?? dom}`, recipientZone(loc, dom), zone);
const friday = new Date("2026-12-18T17:30:00Z");
check("London is closed at 17:30 on Friday", windowOpen("Europe/London", friday), false);
check("Los Angeles is open at the same time", windowOpen("America/Los_Angeles", friday), true);
check("London opens on Monday at 9:00", nextOpen("Europe/London", friday)?.toISOString(), "2026-12-21T09:00:00.000Z");
check("closed at 17:00 exactly", windowOpen("Europe/London", new Date("2026-12-18T17:00:00Z")), false);
process.env.SEND_WINDOW = "9 to 5";
check("a bad SEND_WINDOW keeps the default", windowOpen("Europe/London", friday), false);
process.env.SEND_WINDOW = "";

// ---- Daily cap ramp
process.env.RAMP_START = "2026-12-01";
check("ramp: day 0 is 3", dailyCap(new Date("2026-12-01T10:00:00Z")), 3);
check("ramp: day 4 is 7", dailyCap(new Date("2026-12-05T10:00:00Z")), 7);
check("ramp: stops at the cap", dailyCap(new Date("2027-02-01T10:00:00Z")), 10);
process.env.RAMP_START = "";

// ---- Gate
const good = "Your careers page asks for CVs by email. If this is not relevant, reply 'no' and I will not email again.";
const g = (body: string, more = {}) => gateText({ sales: true, to: "a@b.com", subject: "cv formatting", body, ...more }).length;
check("gate passes a good email", g(good), 0);
check("gate stops a missing opt-out", g("Your careers page asks for CVs by email."), 1);
check("gate lets a follow-up go without the opt-out", g("Here is the sample I made for you.", { followup: true }), 0);
check("gate stops a placeholder", g(`Hi {first_name}. ${good}`), 1);
check("gate stops a placeholder in the subject", g(good, { subject: "hi [name]" }), 1);
check("gate stops 2 links", g(`${good} https://a.com https://b.com`), 1);
check("gate stops HTML", g(`<b>Hi</b> ${good}`), 1);
check("gate stops a bad address", g(good, { to: "nobody" }), 1);
check("gate stops an empty body", g(" "), 1);

const bl = parseBlocklist("acme.com, Jane@Other.co.uk; https://www.third.io/about");
check("blocklist: domain", blockedBy(bl, "x@acme.com", null), "acme.com");
check("blocklist: subdomain", blockedBy(bl, "x@mail.acme.com", null), "acme.com");
check("blocklist: longer name is free", blockedBy(bl, "x@notacme.com", null), null);
check("blocklist: address with a plus tag", blockedBy(bl, "jane+news@other.co.uk", null), "jane@other.co.uk");
check("blocklist: colleague of a listed address is free", blockedBy(bl, "bob@other.co.uk", null), null);
check("blocklist: pasted link", blockedBy(bl, null, "third.io"), "third.io");

// ---- Site signals
const html = `<html><head><script src="https://www.googletagmanager.com/gtag/js?id=AW-123456789"></script></head><body>
<a href="mailto:info@acme.com">Mail</a> <a data-cfemail="${"2a" + [..."jane.doe@acme.com"].map((c) => (c.charCodeAt(0) ^ 0x2a).toString(16).padStart(2, "0")).join("")}">x</a>
<footer>&copy; 2019 Acme. Website by Blue Fox Studio | Privacy</footer></body></html>`;
const s = siteSignals(html).join("\n");
check("signal: Google Ads", /Google Ads/.test(s), true);
check("signal: no viewport", /viewport/.test(s), true);
check("signal: old copyright", /copyright year is 2019/.test(s), true);
check("signal: no Meta pixel", /Meta/.test(s), false);
check("signal: a range uses the last year", /copyright/.test(siteSignals(`<p>© 2010-${new Date().getFullYear()} Acme</p>`).join()), false);
check("footer credit", /built by Blue Fox Studio/.test(siteSignals("<p>Website designed by Blue Fox Studio | Privacy</p>").join()), true);
check("old sitemap", staleSitemap("<lastmod>2022-03-01</lastmod><lastmod>2021-01-01</lastmod>"), "Newest page date in the sitemap is 2022-03-01");
const mails = publishedEmails(html, "acme.com");
check("published emails, also hidden ones", mails.sort(), ["info@acme.com", "jane.doe@acme.com"]);
check("email of the right person", emailOfPerson(mails, "Jane", "Doe"), "jane.doe@acme.com");
check("no guess from info@", emailOfPerson(["info@acme.com"], "Jane", "Doe"), null);
check("no address of another person", emailOfPerson(["john@acme.com"], "Jane", "Doe"), null);
check("private addresses are refused", ["127.0.0.1", "10.0.0.1", "192.168.1.1", "169.254.169.254", "::1", "fd00::1", "::ffff:127.0.0.1"].map(isPublicIp).includes(true), false);
check("a public address is allowed", isPublicIp("8.8.8.8"), true);
check("map rows: no name is dropped, same site is merged", parseBusinesses([{ tags: { name: "A", website: "https://a.in/x" } }, { tags: { name: "A2", website: "a.in" } }, { tags: {} }]).length, 1);

// ---- Queue. The window is off here, except where a test sets it.
process.env.SEND_WINDOW = "off";
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const lead = (id: string, more: any = {}) => ({
  id, campaign_id: "c1", full_name: id, email: `${id}@${id}.com`, domain: `${id}.com`, location: "Leeds, UK", status: "approved",
  subject: "cv formatting", body: good, approved_at: ago(10), updated_at: ago(10), sent_at: null, error: null, gmail_thread_id: null, ...more,
});
function setup(leads: any[], followups: any[] = []) {
  const t: Tables = {
    leads, followups, campaigns: [{ id: "c1", name: "ai-automation" }], app_state: [{ key: "next_send_at", value: ago(1) }],
    gmail_accounts: [{ id: 1, email: "me@test.com", refresh_token: "fake", scopes: "" }],
  };
  return { t, outbox: installFakes(t) };
}

{
  const { t, outbox } = setup([lead("one"), lead("two", { approved_at: ago(5) })]);
  const first = await processQueue();
  check("queue sends the oldest", first.sent?.id, "one");
  check("queue waits for the spacing time", [(await processQueue()).sent, outbox.length], [null, 1]);
  t.app_state[0].value = ago(1);
  await Promise.all([processQueue(), processQueue(), processQueue()]);
  check("3 callers at once send 1 email", [outbox.length, t.leads[1].status], [2, "sent"]);
}
{
  const { t, outbox } = setup([lead("bad", { body: "Hi {name}, no opt-out" }), lead("fine", { approved_at: ago(5) })]);
  await processQueue();
  check("a bad email goes back to review and the next one goes", [t.leads[0].status, /placeholder/.test(t.leads[0].error), t.leads[1].status, outbox.length], ["drafted", true, "sent", 1]);
}
{
  const { t, outbox } = setup([lead("a", { status: "do_not_contact", domain: "acme.com", email: "x@acme.com" }), lead("b", { domain: "acme.com", email: "y@acme.com" })]);
  await processQueue();
  check("a no from one person stops the company", [t.leads[1].status, outbox.length], ["skipped", 0]);
}
{
  const { t, outbox } = setup([lead("p", { status: "sent", sent_at: ago(9000), gmail_thread_id: "th1" }), lead("r", { status: "replied", sent_at: ago(9000), gmail_thread_id: "th2" })], [
    { id: "f0", lead_id: "r", body: "Here is the sample I made.", status: "approved", approved_at: ago(9), updated_at: ago(9), sent_at: null },
    { id: "f1", lead_id: "p", body: "Here is the sample I made.", status: "approved", approved_at: ago(8), updated_at: ago(8), sent_at: null },
  ]);
  await processQueue();
  check("a follow-up goes in the same thread, never after a reply", [t.followups[0].status, t.followups[1].status, outbox[0]?.threadId], ["approved", "sent", "th1"]);
}
{
  const bounced = (n: number) => lead(`b${n}`, { status: "failed", error: "Bounced: the address did not accept the email.", sent_at: ago(100 + n) });
  const { t, outbox } = setup([bounced(1), bounced(2), bounced(3), lead("s1", { status: "sent", sent_at: ago(200) }), lead("next")]);
  await processQueue();
  check("3 bounces of 4 stop the queue", [/3 of the last 4/.test((await pauseReason()) ?? ""), outbox.length], [true, 0]);
  await setPaused(false);
  await processQueue();
  check("resume starts the count again", [await pauseReason(), outbox.length, t.leads[4].status], [null, 1, "sent"]);
  await setPaused(true);
  check("pause works", await pauseReason(), "You paused sending.");
}
{
  const { outbox } = setup([lead("n1", { status: "sent", sent_at: ago(60) }), lead("n2")]);
  process.env.DAILY_CAP = "1";
  await processQueue();
  check("the daily cap stops the queue", outbox.length, 0);
  process.env.DAILY_CAP = "10";
}
// ---- One Google step: sign-in and Gmail
{
  const { t, outbox } = setup([lead("wait")]);
  google.expired = true;
  await processQueue();
  check("an ended connection keeps the email approved", [t.leads[0].status, outbox.length, await gmailExpired()], ["approved", 0, true]);
  google.expired = false;
  const u = new URL(signInUrl("s1"));
  check("sign-in asks for Gmail too", [/gmail\.send/.test(u.searchParams.get("scope")!), u.searchParams.get("access_type"), u.searchParams.get("redirect_uri")], [true, "offline", "http://localhost:3001/api/auth/callback"]);
  check("sign-in saves the Gmail connection", [await saveGmail(await signIn("code")), t.gmail_accounts[0].refresh_token, await gmailExpired()], [null, "new-key", false]);
  await processQueue();
  check("the waiting email goes after the new connection", [t.leads[0].status, outbox.length], ["sent", 1]);
  const all = google.scope;
  google.scope = "openid email";
  check("sign-in without the Gmail boxes keeps the old connection", [/tick the Gmail boxes/.test((await saveGmail(await signIn("code"))) ?? ""), t.gmail_accounts[0].refresh_token], [true, "new-key"]);
  google.scope = all;
}

// ---- Remove old emails
{
  const { t, outbox } = setup(
    [
      lead("draft", { status: "drafted" }), lead("appr"), lead("skip", { status: "skipped", error: "Too large." }), lead("fail", { status: "failed", error: "Token expired" }),
      lead("sent", { status: "sent", sent_at: ago(99) }), lead("bounce", { status: "failed", error: "Bounced: x", sent_at: ago(99) }), lead("dnc", { status: "do_not_contact" }),
      lead("other", { status: "drafted", campaign_id: "c2" }),
    ],
    [{ id: "f1", lead_id: "sent", body: "x", status: "drafted", updated_at: ago(1) }, { id: "f2", lead_id: "other", body: "x", status: "drafted", updated_at: ago(1) }],
  );
  check("remove counts", await removeLeads({ campaignId: "c1" }), { removed: 4, approved_cancelled: 1, followups_cancelled: 1 });
  const status = () => t.leads.map((l) => l.status);
  check("sent, bounced, do-not-contact and other campaigns stay", status(), ["skipped", "skipped", "skipped", "skipped", "sent", "failed", "do_not_contact", "drafted"]);
  await processQueue();
  check("a removed approved email is not sent", outbox.length, 0);
  check("a second remove changes nothing", (await removeLeads({ campaignId: "c1" })).removed, 0);
  check("put back", [(await restoreLeads()).restored, status().slice(0, 4), t.leads[2].error, t.leads[3].error], [4, ["drafted", "drafted", "skipped", "failed"], "Too large.", "Token expired"]);
}
{
  // Wednesday 07:00 UTC: 11:00 in Dubai (open), 07:00 in Leeds (closed).
  const RealDate = Date;
  const fixed = RealDate.parse("2026-12-16T07:00:00Z");
  globalThis.Date = class extends RealDate {
    constructor(...args: any[]) {
      super(...((args.length ? args : [fixed]) as [number]));
    }
    static now() {
      return fixed;
    }
  } as DateConstructor;
  process.env.SEND_WINDOW = "";
  const { t, outbox } = setup([lead("uk"), lead("uae", { location: "Dubai, UAE", approved_at: ago(5) })]);
  await processQueue();
  check("a closed window does not block other leads", [t.leads[0].status, t.leads[1].status, outbox.length], ["approved", "sent", 1]);
  const q = await queueStatus();
  check("the dashboard says who waits, and until when", [q.waiting, q.outsideWindow, q.windowOpensAt], [1, 1, "2026-12-16T09:00:00.000Z"]);
  globalThis.Date = RealDate;
}

console.log(failed ? `\n${failed} test(s) failed.` : "\nAll tests passed. No email was sent.");
process.exitCode = failed ? 1 : 0;
