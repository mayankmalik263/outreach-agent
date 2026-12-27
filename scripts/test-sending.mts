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
const { pauseReason, processQueue, queueStatus, sendNow, setPaused } = await import("../src/lib/sender");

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

// ---- Daily desk
process.env.SEND_WINDOW = "off";
const { runDesk } = await import("../src/lib/desk");
const { buildPlan, planDays } = await import("../src/lib/plan");
const { movesFor, stageOf } = await import("../src/lib/stages");
const { track } = await import("../src/lib/activity");
const { dueFollowups } = await import("../src/lib/followups");
const { updateLead } = await import("../src/lib/db");
const said = (p: Promise<any>) => p.then((r) => r.message as string, (e) => `ERROR ${e.message}`);
{
  const { t, outbox } = setup([lead("d1", { status: "drafted" }), lead("d2", { status: "drafted", body: "Hi {first_name}" }), lead("sentone", { status: "sent", sent_at: ago(99) })]);
  const seen = (i: number) => ({ id: t.leads[i].id, seen: t.leads[i].updated_at });
  check("approve takes the good draft and names the bad one", /^1 email approved\. Not approved: d2/.test(await said(runDesk({ do: "approve", items: [seen(0), seen(1)] }))), true);
  check("approve changes only the good draft", t.leads.map((l) => l.status), ["approved", "drafted", "sent"]);
  const act = t.activity.at(-1);
  check("undo of an approval gives a draft", [await said(runDesk({ do: "undo", id: act.id })), t.leads[0].status], ["Undone.", "drafted"]);
  check("a second undo is refused", /already undone/.test(await said(runDesk({ do: "undo", id: act.id }))), true);
  const old = seen(0);
  await new Promise((r) => setTimeout(r, 5));
  await track("claude", () => "Wrote the email", () => updateLead(t.leads[0], { body: `New text. ${good}` }));
  check("a text that changed after you read it is not approved", [/Read it again/.test(await said(runDesk({ do: "approve", items: [old] }))), t.leads[0].status], [true, "drafted"]);
  check("your edit does not overwrite Claude's new text", [/while you typed/.test(await said(runDesk({ do: "save_email", ...old, subject: "mine", body: good }))), /New text/.test(t.leads[0].body)], [true, true]);
  await runDesk({ do: "undo", id: t.activity.at(-1).id });
  check("undo of a Claude rewrite gives the old text", t.leads[0].body, good);
  await runDesk({ do: "approve", items: [seen(0)] });
  const approval = t.activity.at(-1).id;
  await processQueue();
  check("undo cannot bring back a sent email", [/cannot be undone/.test(await said(runDesk({ do: "undo", id: approval }))), t.leads[0].status, outbox.length], [true, "sent", 1]);
  check("the app logs what it sent", t.activity.at(-1).label, "Sent the email to d1");
  check("skip leaves a sent email alone", /cannot be skipped/.test(await said(runDesk({ do: "skip", ids: ["sentone"] }))), true);
}
{
  const { t } = setup([lead("a", { status: "sent", sent_at: ago(99) }), lead("b"), lead("c", { status: "new", email: null, subject: null, body: null })], [{ id: "f", lead_id: "a", body: good, status: "approved", updated_at: ago(1) }]);
  await runDesk({ do: "stage", id: "a", to: "Call" });
  check("a deal move stops the follow-up", [stageOf(t.leads[0]), t.leads[0].status, t.followups[0].status], ["Call", "replied", "cancelled"]);
  await runDesk({ do: "undo", id: t.activity.at(-1).id });
  check("undo of the move", [stageOf(t.leads[0]), t.followups[0].status], ["Contacted", "drafted"]);
  check("no move to Approved", [movesFor(t.leads[2]).includes("Approved"), /Review/.test(await said(runDesk({ do: "stage", id: "c", to: "Approved" })))], [false, true]);
  check("an approved email keeps its address", /Cancel the send/.test(await said(runDesk({ do: "edit", id: "b", field: "email", value: "x@y.com" }))), true);
  check("a used address is refused", /already has/.test(await said(runDesk({ do: "edit", id: "c", field: "email", value: "b@b.com" }))), true);
  await runDesk({ do: "edit", id: "c", field: "email", value: "New@C.com" });
  check("a new address makes the lead ready", [t.leads[2].email, t.leads[2].status], ["new@c.com", "ready"]);
  await runDesk({ do: "stage", id: "a", to: "Do not contact" });
  const row = { company: "", name: "", title: "", place: "", email: "", website: "", tags: "", notes: "" };
  const msg = await said(runDesk({ do: "import", campaign_id: "c1", rows: [{ ...row, company: "Green Fork", name: "Neha Verma", email: "neha@greenfork.in", tags: "food; noida" }, { ...row, company: "x", email: "b@b.com" }, { ...row, company: "A", email: "z@a.com" }, { ...row, company: "y", email: "nope" }] }));
  check("import", [msg, t.leads.at(-1).domain, t.leads.at(-1).tags], ["1 lead imported. Left out: 1 already in the sheet, 1 on the do-not-contact list, 1 bad email address.", "greenfork.in", ["food", "noida"]]);
}
{
  const { t } = setup([lead("a", { status: "ready", first_name: "Asha", company: "Leaf", problem_id: "p" }), lead("b", { status: "ready", first_name: "Ben", company: "Oak" }), lead("c")]);
  t.templates = [{ id: "t", name: "Main", subject: "hi {company}", body: `Hi {first_name}. You say "{quote}". ${good}` }];
  t.lead_problems = [{ id: "p", task: "They type orders", evidence: [{ quote: "order on WhatsApp" }] }];
  const msg = await said(runDesk({ do: "template_use", id: "t", ids: ["a", "b", "c"] }));
  check("a template fills the fields and never leaves a gap", [t.leads[0].subject, t.leads[0].status, /order on WhatsApp/.test(t.leads[0].body), t.leads[1].status, /b \(no quote\)|Oak \(no quote\)/.test(msg), t.leads[2].status], ["hi Leaf", "drafted", true, "ready", true, "approved"]);
}
{
  const wait = (d: number) => ago(d * 1440);
  const { t } = setup([lead("x", { status: "sent", sent_at: wait(30), gmail_thread_id: "th" }), lead("won", { status: "sent", deal_stage: "lost", sent_at: wait(30), gmail_thread_id: "th" })]);
  t.sequence_steps = [{ step: 1, days: 4, enabled: true }, { step: 2, days: 7, enabled: true }, { step: 3, days: 14, enabled: false }];
  const due = async () => (await dueFollowups()).map((l) => `${l.id}${l.followup_number}`);
  check("the first follow-up is due, not for a lost deal", await due(), ["x1"]);
  t.followups.push({ id: "1", lead_id: "x", status: "sent", sent_at: wait(2), updated_at: wait(2) });
  check("the second waits its own days", await due(), []);
  t.followups[0].sent_at = wait(15);
  check("then the second is due", await due(), ["x2"]);
  t.followups.push({ id: "2", lead_id: "x", status: "sent", sent_at: wait(14), updated_at: wait(14) });
  check("a step that is off is not due", await due(), []);
}
{
  process.env.SEND_WINDOW = "";
  process.env.DAILY_CAP = "2";
  const wed = new Date("2026-12-16T03:00:00Z"); // 08:30 in India
  const at = (n: number, more = {}) => lead(`p${n}`, { location: "Pune, India", approved_at: `2026-12-15T0${n}:00:00Z`, ...more }) as any;
  const plan = buildPlan([at(1), at(2), at(3), at(4, { send_after: "2026-12-20T18:30:00Z" }), at(5, { status: "sent" })], [], 1, wed);
  check("plan: the cap moves emails to the next day, and your date counts", plan.map((p) => `${p.id} ${p.day}`), ["p1 2026-12-16", "p2 2026-12-17", "p3 2026-12-17", "p4 2026-12-21"]);
  check("plan: opens at 9:00 in India", plan[0].at, "2026-12-16T03:30:00.000Z");
  check("plan days skip the weekend", planDays(wed), ["2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22"]);
  process.env.DAILY_CAP = "10";
  process.env.SEND_WINDOW = "off";
  const { outbox } = setup([lead("later", { send_after: new Date(Date.now() + 86_400_000).toISOString() })]);
  await processQueue();
  check("an email with a later day waits", [outbox.length, (await queueStatus()).outsideWindow], [0, 1]);
}

// ---- Send now, and the counts that the chat gets
{
  process.env.SEND_WINDOW = "00:00-00:01"; // closed, so only "Send now" can send
  const { deskCounts } = await import("../src/lib/counts");
  const closed = setup([lead("w")]);
  await processQueue();
  check("the queue waits outside office hours", [closed.outbox.length, closed.t.leads[0].status], [0, "approved"]);
  const later = new Date(Date.now() + 86_400_000).toISOString();
  const rows = [lead("draft", { status: "drafted" }), lead("late", { send_after: later }), lead("stale"), lead("bad", { body: "No opt-out here." }), lead("boss", { domain: "no.com", email: "x@no.com" }), lead("no", { status: "do_not_contact", domain: "no.com" }), lead("went", { status: "sent", sent_at: ago(3000), gmail_thread_id: "th" }), lead("other", { status: "drafted", campaign_id: "c2" })];
  const { t, outbox } = setup(rows, [{ id: "f", lead_id: "went", body: good, status: "drafted", updated_at: ago(1) }]);
  t.campaigns.push({ id: "c2", name: "websites" });
  const c = await deskCounts();
  check("the counts cover all campaigns", [c.review, c.approved, c.followups, c.stages.Contacted], [2, 4, 1, 1]);
  const item = (id: string) => ({ kind: "lead" as const, id, seen: t.leads.find((l) => l.id === id).updated_at });
  const items = [item("draft"), item("late"), { ...item("stale"), seen: ago(99) }, item("bad"), item("boss"), { kind: "followup" as const, id: "f", seen: t.followups[0].updated_at }];
  const r = await sendNow(items, 0);
  check("send now sends drafts, later days and follow-ups at any time", [r.sent, outbox.length, t.followups[0].status], [["draft", "late", "went"], 3, "sent"]);
  check("send now keeps the checks", [r.problems.length, /Read it again/.test(r.problems[0]), /do-not-contact/.test(r.problems[2]), t.leads[2].status], [3, true, true, "approved"]);
  check("send now never sends twice", [(await sendNow([item("draft")], 0)).sent.length, outbox.length], [0, 3]);
  const twice = item("other");
  const both = await Promise.all([sendNow([twice], 0), sendNow([twice], 0)]);
  check("two clicks send one email", [both.flatMap((x) => x.sent), outbox.length], [["other"], 4]);
  check("the counts follow", [(await deskCounts()).review, (await deskCounts()).sentToday], [0, 4]);
  process.env.DAILY_CAP = "4";
  check("send now stops at the daily limit", /limit of 4/.test((await sendNow([item("stale")], 0)).problems[0]), true);
  process.env.DAILY_CAP = "10";
  await setPaused(true);
  check("send now stops when sending is paused", await sendNow([item("stale")], 0).catch((e) => /Resume sending/.test(e.message)), true);
  await setPaused(false);
  google.expired = true;
  check("send now says when Gmail is not connected", [await sendNow([item("stale")], 0).catch((e) => /Connect Gmail/.test(e.message)), t.leads[2].status], [true, "approved"]);
  google.expired = false;
  process.env.SEND_WINDOW = "off";
}

// ---- The same person twice in the sheet
{
  const twin = (id: string, more: any = {}) => lead(id, { email: "Asha@leaf.in", ...more });
  const { t, outbox } = setup([twin("one", { status: "drafted" }), twin("two", { status: "drafted", email: "asha@leaf.in" }), twin("three", { email: "asha@leaf.in", approved_at: ago(1) })]);
  t.leads[0].email = "asha@leaf.in";
  const seen = (i: number) => t.leads[i].updated_at;
  check("approve refuses a second email to one person", [/already approved/.test(await said(runDesk({ do: "approve", items: [{ id: "one", seen: seen(0) }] }))), t.leads[0].status], [true, "drafted"]);
  check("send now sends one", [(await sendNow([{ kind: "lead", id: "one", seen: seen(0) }, { kind: "lead", id: "two", seen: seen(1) }], 0)).problems.length, outbox.length], [1, 1]);
  await processQueue();
  check("the queue skips the other one", [t.leads[2].status, /already got an email/.test(t.leads[2].error), outbox.length], ["skipped", true, 1]);
  const { saveLeads } = await import("../src/lib/leads");
  const p = { full_name: "Pia Rao", first_name: "Pia", last_name: "Rao", title: null, company: "Oak", domain: "oak.in", location: null, apollo_id: null, source: "village" };
  check("one search with the same person twice gives one lead", (await saveLeads("ai-automation", [{ ...p, linkedin_url: "https://a" }, { ...p, linkedin_url: "https://b" }])).length, 1);
}

// ---- A send that stops halfway, and a lead that you move during the reply check
{
  const { t, outbox } = setup([lead("stuck", { status: "sending", updated_at: ago(60) }), lead("busy", { status: "sending", updated_at: new Date().toISOString() })]);
  await processQueue();
  check("a stuck send asks you to look in Gmail", [t.leads.map((l) => l.status), /Maybe sent/.test(t.leads[0].error), outbox.length], [["failed", "sending"], true, 0]);
}
{
  const { t, outbox } = setup([lead("gone", { status: "drafted" })]);
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: any, init: any = {}) => (String(init.body).includes('"status":"sent"') ? Response.json({ message: "no connection" }, { status: 500 }) : real(input, init))) as typeof fetch;
  const r = await sendNow([{ kind: "lead", id: "gone", seen: t.leads[0].updated_at }], 0);
  globalThis.fetch = real;
  check("an email that left is never reported as not sent", [r.problems, r.sent.length, outbox.length, t.leads[0].status], [[], 1, 1, "sending"]);
}
{
  const { checkReplies } = await import("../src/lib/sender");
  const { t } = setup(["quiet", "answer", "moved"].map((id) => lead(id, { status: "sent", sent_at: ago(99), gmail_thread_id: id })));
  t.gmail_accounts[0].scopes = google.scope;
  const before = t.leads[0].updated_at;
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const id = String(input).match(/threads\/(\w+)/)?.[1];
    if (!id) return real(input, init);
    if (id === "moved") t.leads[2].status = "do_not_contact";
    return Response.json({ messages: [{ id: "x", internalDate: "1", payload: { headers: [{ name: "From", value: id === "quiet" ? "me@test.com" : "them@x.in" }] } }] });
  }) as typeof fetch;
  const r = await checkReplies();
  globalThis.fetch = real;
  check("the reply check keeps your choice and marks only real changes", [r.checked, r.replied.length, t.leads.map((l) => l.status), t.leads[0].updated_at === before], [3, 1, ["sent", "replied", "do_not_contact"], true]);
}

// ---- Two things at the same time, and sends with no clear answer
{
  const { registerTools } = await import("../src/lib/mcp-tools");
  const { findEmail } = await import("../src/lib/leads");
  const { dueFollowups } = await import("../src/lib/followups");
  const tools: Record<string, (a: any) => Promise<any>> = {};
  registerTools({ registerTool: (name: string, _c: unknown, run: any) => (tools[name] = run) } as any, { dashboardUrl: "x" });
  const claude = async (name: string, args: any) => String((await tools[name](args)).content[0].text);
  const item = (l: any, kind: "lead" | "followup" = "lead") => ({ kind, id: l.id, seen: l.updated_at });
  // Runs `act` one time, just before the first request that matches. It can return its own answer.
  const during = (match: (url: string) => boolean, act: (go: () => Promise<Response>) => Promise<Response | void>) => {
    const real = globalThis.fetch;
    let done = false;
    globalThis.fetch = (async (input: any, init: any = {}) => {
      if (done || !match(String(input.url ?? input))) return real(input, init);
      done = true;
      return (await act(() => real(input, init) as Promise<Response>)) ?? real(input, init);
    }) as typeof fetch;
  };
  {
    const { t, outbox } = setup([lead("rw", { status: "drafted", first_name: "Rw" })]);
    t.campaigns[0].name = "internship";
    during((u) => u.includes("/campaigns"), async () => void (await sendNow([item(t.leads[0])], 0)));
    const answer = await claude("save_draft", { lead_id: "rw", subject: "second text", body: good });
    check("a rewrite cannot turn a sent email into a draft", [/changed while/.test(answer), t.leads[0].status, t.leads[0].subject, outbox.length], [true, "sent", "cv formatting", 1]);
  }
  {
    const { t } = setup([lead("dn", { status: "new", email: null, first_name: "Dn", last_name: "Doe" })]);
    let moved = false;
    during((u) => !u.startsWith(FAKE_URL), async () => { moved = true; await runDesk({ do: "stage", id: "dn", to: "Do not contact" }); });
    const answer = await said(findEmail("dn"));
    check("an email search keeps Do not contact", [moved, /changed while/.test(answer), t.leads[0].status], [true, true, "do_not_contact"]);
  }
  {
    const { t, outbox } = setup(["a", "b", "c"].map((x) => lead(x, { status: "failed", sent_at: ago(3000), error: "Bounced: x" })));
    const draft = await claude("save_draft", { lead_id: "a", subject: "new text", body: good });
    const skip = await claude("skip_lead", { lead_id: "b", reason: "address bounced" });
    await runDesk({ do: "stage", id: "c", to: "Do not contact" });
    check("Claude cannot change a bounced lead, and the bounce stop stays on", [/already went out/.test(draft), /already went out/.test(skip), t.leads.map((l) => l.status), /3 of the last 3/.test((await pauseReason()) ?? "")], [true, true, ["failed", "failed", "do_not_contact"], true]);
    Object.assign(t.leads[0], { status: "approved", error: null });
    t.leads.length = 1;
    await processQueue();
    check("the queue never sends a second first email", outbox.length, 0);
  }
  {
    const { t, outbox } = setup([lead("net"), lead("twin", { status: "drafted", email: "net@net.com" })]);
    during((u) => u.includes("messages/send"), async (go) => { await go(); throw new TypeError("fetch failed"); });
    const first = await sendNow([item(t.leads[0])], 0);
    const again = await sendNow([item(t.leads[0])], 0);
    const approve = await said(runDesk({ do: "approve", items: [{ id: "net", seen: t.leads[0].updated_at }] }));
    const twin = await sendNow([item(t.leads[1])], 0);
    const text = await claude("save_draft", { lead_id: "net", subject: "new text", body: good });
    check("no answer from Gmail: no second email in any way", [first, again].map((r) => /Maybe sent/.test(r.problems[0])).concat(/Maybe sent/.test(approve), twin.problems.length === 1, /cannot get a new draft/.test(text), outbox.length === 1), Array(6).fill(true));
    const yes = await runDesk({ do: "stage", id: "net", to: "Contacted" });
    const sent = [t.leads[0].status, Boolean(t.leads[0].sent_at), t.leads[0].error];
    await runDesk({ do: "undo", id: yes.activityId! });
    const undone = [t.leads[0].status, t.leads[0].sent_at, /Maybe sent/.test(t.leads[0].error)];
    await runDesk({ do: "stage", id: "net", to: "Drafted" });
    await sendNow([item(t.leads[0])], 0);
    check("you say if it is in Sent, with undo", [sent, undone, t.leads[0].status, outbox.length], [["sent", true, null], ["failed", null, true], "sent", 2]);
  }
  {
    const { t, outbox } = setup([lead("no")]);
    during((u) => u.includes("messages/send"), async () => Response.json({ error: { message: "Invalid To header" } }, { status: 400 }));
    await sendNow([item(t.leads[0])], 0);
    await sendNow([item(t.leads[0])], 0);
    check("a clear no from Gmail can be sent again", [t.leads[0].status, outbox.length], ["sent", 1]);
  }
  {
    const { t, outbox } = setup([lead("fu", { status: "sent", sent_at: ago(60 * 24 * 14), gmail_thread_id: "t1" })], [{ id: "f1", lead_id: "fu", body: good, status: "approved", sent_at: null, approved_at: ago(9), updated_at: ago(9) }]);
    during((u) => u.includes("messages/send"), async (go) => { await go(); throw new TypeError("fetch failed"); });
    await sendNow([item(t.followups[0], "followup")], 0);
    const again = await sendNow([item(t.followups[0], "followup")], 0);
    const approve = await said(runDesk({ do: "followup", id: "f1", seen: t.followups[0].updated_at, to: "approved" }).catch((e) => Promise.reject(e)));
    check("a follow-up with no answer waits for you", [/Maybe sent/.test(again.problems[0]), /Maybe sent/.test(approve), (await dueFollowups()).length, outbox.length], [true, true, 0, 1]);
  }
  {
    const { t, outbox } = setup([lead("un", { status: "drafted", body: `Old text. ${good}` })]);
    const edit = await runDesk({ do: "save_email", id: "un", seen: t.leads[0].updated_at, subject: "cv formatting", body: `New text. ${good}` });
    await runDesk({ do: "approve", items: [{ id: "un", seen: t.leads[0].updated_at }] });
    const undo = await runDesk({ do: "undo", id: edit.activityId! });
    await processQueue();
    check("undo of the text takes the approval back", [/draft again/.test(undo.message), t.leads[0].status, /^Old/.test(t.leads[0].body), outbox.length], [true, "drafted", true, 0]);
  }
  {
    const { outbox, t } = setup([lead("p1"), lead("p2"), lead("p3")]);
    during((u) => u.includes("messages/send"), async () => void (await setPaused(true)));
    const r = await sendNow(t.leads.map((l) => item(l)), 0);
    check("Pause stops a running Send all", [r.sent.length, r.problems, outbox.length], [1, ["2 not sent: You paused sending."], 1]);
  }
  {
    const { outbox, t } = setup([lead("e1"), lead("e3")]);
    const r = await sendNow([item(t.leads[0]), { kind: "lead", id: "gone", seen: "x" }, item(t.leads[1])], 0);
    check("an error in Send all keeps the result and the rest", [r.sent.length, r.problems.length, outbox.length], [2, 1, 2]);
  }
  {
    process.env.DAILY_CAP = "1";
    const { outbox, t } = setup([lead("c1"), lead("c2")]);
    const seen = t.leads.map((l) => item(l));
    await Promise.all(seen.map((x) => sendNow([x], 0)));
    const both = outbox.length;
    for (const x of seen) await sendNow([x], 0);
    check("two sends at the same time keep the daily limit", [both <= 1, outbox.length, t.leads.filter((l) => l.status === "approved").length], [true, 1, 1]);
    process.env.DAILY_CAP = "10";
  }
  {
    const old = { id: "f1", lead_id: "ff", body: good, status: "failed", error: "Gmail send failed: x", sent_at: null, updated_at: ago(9), created_at: ago(9) };
    const { t } = setup([lead("ff", { status: "sent", sent_at: ago(60 * 24 * 14), gmail_thread_id: "t1" })], [old]);
    const due = (await dueFollowups()).length;
    const text = "Your careers page still asks people to send a CV by email. I made a short sample page that reads each CV and fills the sheet for you. Shall I send the link? Reply 'no' and I will not write again.";
    await claude("save_followup", { lead_id: "ff", body: text });
    check("a failed follow-up is replaced, not doubled", [due, t.followups.length, t.followups[0].id, t.followups[0].status, t.followups[0].body], [0, 1, "f1", "drafted", text]);
    t.followups.length = 0;
    await claude("save_followup", { lead_id: "ff", body: text });
    await runDesk({ do: "undo", id: t.activity.at(-1)!.id });
    check("undo of a new follow-up does not use up the step", [t.followups.length, (await dueFollowups()).length], [0, 1]);
    await claude("save_followup", { lead_id: "ff", body: text });
    t.followups[0].updated_at = new Date(Date.now() + 1000).toISOString();
    await said(runDesk({ do: "undo", id: t.activity.at(-1)!.id }));
    check("undo keeps a follow-up that you edited", t.followups.length, 1);
  }
  {
    const { t } = setup([lead("day", { status: "drafted", send_after: new Date(Date.now() + 5 * 86_400_000).toISOString() })]);
    await runDesk({ do: "approve", items: [{ id: "day", seen: t.leads[0].updated_at }] });
    check("a new approval forgets the old calendar day", [t.leads[0].status, t.leads[0].send_after], ["approved", null]);
  }
  {
    const { checkReplies } = await import("../src/lib/sender");
    const { t } = setup([lead("auto", { status: "sent", sent_at: ago(99), gmail_thread_id: "auto" })]);
    t.gmail_accounts[0].scopes = google.scope;
    const dates = [Date.now() - 50_000];
    const real = globalThis.fetch;
    let down = false;
    globalThis.fetch = (async (input: any, init: any = {}) => {
      if (!String(input).includes("/threads/")) return real(input, init);
      return down ? Response.json({ error: { message: "Backend error" } }, { status: 500 }) : Response.json({ messages: dates.map((d) => ({ id: "x", internalDate: String(d), payload: { headers: [{ name: "From", value: "them@x.in" }] } })) });
    }) as typeof fetch;
    await checkReplies();
    const first = t.leads[0].status;
    await runDesk({ do: "stage", id: "auto", to: "Contacted" });
    await checkReplies();
    const kept = t.leads[0].status;
    dates.push(Date.now());
    await checkReplies();
    check("a rejected auto-reply stays rejected, a new reply counts", [first, kept, t.leads[0].status], ["replied", "sent", "replied"]);
    t.leads[0].status = "sent";
    down = true;
    const bad = await checkReplies();
    google.expired = true;
    const ended = await checkReplies();
    google.expired = false;
    globalThis.fetch = real;
    check("the reply check says why it checked nothing", [/Backend error/.test(bad.skipped ?? ""), /connection ended/.test(ended.skipped ?? ""), await gmailExpired()], [true, true, true]);
  }
  {
    const quote = "send your order on WhatsApp";
    const cards = (id: string) => [{ id: "old", lead_id: id, task: "Old task", evidence: [], confidence: "high", chosen: true, rejected: false }];
    const problems = [{ task: "The team types each order into a sheet by hand", evidence: [{ source_id: "S1", quote }], confidence: "high", fix: "An order page that fills the sheet" }];
    const start = (status: string) => {
      const { t } = setup([lead("pc", { status, problem_id: "old" })]);
      t.lead_sources = [{ id: "s", lead_id: "pc", ref: "S1", kind: "page", url: null, title: null, excerpt: `Please ${quote} before noon.` }];
      t.lead_problems = cards("pc");
      return t;
    };
    let t = start("sent");
    const refused = await claude("save_problems", { lead_id: "pc", problems });
    const sent = [/stays/.test(refused), t.lead_problems.map((p) => p.id)];
    t = start("ready");
    const real = globalThis.fetch;
    globalThis.fetch = (async (input: any, init: any = {}) => (String(input.url ?? input).includes("/lead_problems") && init.method === "POST" ? Response.json({ message: "no connection" }, { status: 500 }) : real(input, init))) as typeof fetch;
    await claude("save_problems", { lead_id: "pc", problems });
    globalThis.fetch = real;
    const failedSave = [t.lead_problems.length, t.leads[0].problem_id];
    await claude("save_problems", { lead_id: "pc", problems });
    check("problem cards: kept after a send and after an error, replaced when saved", [sent, failedSave, t.lead_problems.length, t.leads[0].problem_id === t.lead_problems[0].id], [[true, ["old"]], [1, "old"], 1, true]);
  }
  {
    // Both turns are stopped before Claude starts, so this never runs the real Claude.
    const { chatTurn } = await import("../src/lib/chat");
    const { t } = setup([]);
    const stop = new AbortController();
    stop.abort();
    const one = chatTurn({ message: "first", signal: stop.signal });
    const thread = ((await one.next()).value as any).thread.id;
    const two = chatTurn({ threadId: thread, message: "second", signal: stop.signal });
    const waits = two.next();
    let started = false;
    void waits.then(() => (started = true));
    await new Promise((r) => setTimeout(r, 400));
    const early = started;
    while (!(await one.next()).done);
    await waits;
    while (!(await two.next()).done);
    const answers = t.chat_messages.filter((m) => m.role === "assistant");
    check("Stop in the first moment stops Claude, and the next message waits for the save", [early, answers.map((m) => [m.content, m.meta.stopped])], [false, [["", true], ["", true]]]);
  }
}

console.log(failed ? `\n${failed} test(s) failed.` : "\nAll tests passed. No email was sent.");
process.exitCode = failed ? 1 : 0;
