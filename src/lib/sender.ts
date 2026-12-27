import { note } from "./activity";
import { campaignName, db, getLead, type Followup, type Lead } from "./db";
import { dailyCap } from "./env";
import { blockedBy, gateText, loadBlocklist, sameAddress, type Blocklist } from "./gate";
import { canReadMetadata, gmailReady, connectedGmail, sendEmail, threadMessages } from "./gmail";
import { MAYBE_SENT, maybeSent, stageOf } from "./stages";
import { isSales } from "./style";
import { appTimeZone, nextOpen, recipientZone, windowOpen } from "./window";

// Midnight (in APP_TZ) of the day that holds `now`.
export function startOfDay(now = new Date()): string {
  const tz = appTimeZone();
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const offset =
    new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longOffset" })
      .formatToParts(now)
      .find((p) => p.type === "timeZoneName")
      ?.value.replace("GMT", "") || "+00:00";
  return new Date(`${date}T00:00:00${offset === "" ? "+00:00" : offset}`).toISOString();
}

// First emails + follow-ups sent today. Both count toward the daily cap.
export async function sentToday(): Promise<number> {
  const { data, error } = await db().rpc("sent_count_today", { p_tz: appTimeZone() });
  if (error) throw new Error(`Could not count the emails of today: ${error.message}`);
  return data as number;
}

export type QueueStatus = {
  waiting: number;
  // Approved emails that wait for office hours, and when the first of them can go.
  outsideWindow: number;
  windowOpensAt: string | null;
  paused: string | null;
};

export async function queueStatus(): Promise<QueueStatus> {
  const [leads, followups, paused] = await Promise.all([
    db().from("leads").select("*").eq("status", "approved"),
    db().from("followups").select("lead_id").eq("status", "approved"),
    pauseReason(),
  ]);
  const ids = (followups.data ?? []).map((f) => f.lead_id as string);
  const { data: parents } = ids.length ? await db().from("leads").select("location, domain").in("id", ids) : { data: [] };
  type Target = Pick<Lead, "location" | "domain" | "send_after">;
  const targets = [...(leads.data ?? []), ...(parents ?? [])] as Target[];
  // The first moment for each email: now, or the day that you chose in the calendar.
  const from = (l: Target) => new Date(Math.max(Date.now(), Date.parse(l.send_after ?? "") || 0));
  const closed = targets.filter((l) => from(l).getTime() > Date.now() || !windowOpen(recipientZone(l.location, l.domain)));
  const opens = closed.map((l) => (nextOpen(recipientZone(l.location, l.domain), from(l)) ?? from(l)).getTime());
  return {
    waiting: targets.length,
    outsideWindow: closed.length,
    windowOpensAt: opens.length ? new Date(Math.min(...opens)).toISOString() : null,
    paused,
  };
}

// ---- Pause and bounce stop ------------------------------------------------------------

const MAX_BOUNCE_RATE = 0.05;
const MIN_BOUNCES = 3; // one or two bad addresses are not a pattern

// Why sending is stopped, or null. A high bounce rate harms the Gmail account, so it stops the queue
// until Mayank clicks Resume. Resume starts the bounce count again.
export async function pauseReason(): Promise<string | null> {
  const { data: rows, error } = await db().from("app_state").select("key, value").in("key", ["sending_paused_at", "sending_resumed_at"]);
  if (error) throw new Error(`Could not read the sending state: ${error.message}`);
  const state = new Map((rows ?? []).map((r) => [r.key as string, r.value as string]));
  if (state.has("sending_paused_at")) return "You paused sending.";
  const { data, error: e2 } = await db()
    .from("leads")
    .select("status, error")
    .gt("sent_at", state.get("sending_resumed_at") ?? "1970-01-01T00:00:00Z")
    .order("sent_at", { ascending: false })
    .limit(50);
  if (e2) throw new Error(`Could not read the bounce rate: ${e2.message}`);
  const sent = (data ?? []).length;
  const bounced = (data ?? []).filter((l) => /^Bounced/.test(l.error ?? "")).length;
  if (bounced < MIN_BOUNCES || bounced / sent <= MAX_BOUNCE_RATE) return null;
  return `${bounced} of the last ${sent} emails bounced. Check the addresses before you resume.`;
}

export async function setPaused(paused: boolean): Promise<void> {
  const write = paused
    ? await db().from("app_state").upsert({ key: "sending_paused_at", value: now() })
    : await db().from("app_state").upsert({ key: "sending_resumed_at", value: now() });
  if (write.error) throw new Error(write.error.message);
  if (!paused) {
    const { error } = await db().from("app_state").delete().eq("key", "sending_paused_at");
    if (error) throw new Error(error.message);
  }
}

const now = () => new Date().toISOString();
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
// The first words of the activity line.
const outcome = (r: { sent: Lead | null; failed: Lead | null }) => (r.sent ? "Sent" : r.failed && maybeSent(r.failed) ? "Got no answer from Gmail for" : "Could not send");

async function sendFirst(lead: Lead): Promise<{ sent: Lead | null; failed: Lead | null }> {
  let res: Awaited<ReturnType<typeof sendEmail>>;
  try {
    if (!lead.email || !lead.subject || !lead.body) throw new Error("Missing email, subject, or body.");
    res = await sendEmail({ to: lead.email, subject: lead.subject, body: lead.body });
  } catch (e) {
    const { data: updated } = await db()
      .from("leads")
      .update({ status: "failed", error: why(e), updated_at: now() })
      .eq("id", lead.id)
      .select("*")
      .single();
    return { sent: null, failed: updated as Lead };
  }
  const { data, error } = await db()
    .from("leads")
    .update({ status: "sent", sent_at: now(), gmail_message_id: res.id, gmail_thread_id: res.threadId, message_id_header: res.messageId, error: null, updated_at: now() })
    .eq("id", lead.id)
    .select("*")
    .single();
  // Gmail has the email. Never report a failure here, or it goes out twice. releaseStuck() asks Mayank to look.
  if (error) console.error("[queue] sent, but not saved:", error.message);
  return { sent: (data ?? lead) as Lead, failed: null };
}

async function sendFollowup(f: Followup): Promise<{ sent: Lead | null; failed: Lead | null }> {
  const lead = await getLead(f.lead_id);
  try {
    if (!lead.email || !lead.subject || !lead.gmail_thread_id) throw new Error("The first email has no Gmail thread.");
    const subject = /^re:/i.test(lead.subject) ? lead.subject : `Re: ${lead.subject}`;
    const res = await sendEmail({
      to: lead.email,
      subject,
      body: f.body,
      threadId: lead.gmail_thread_id,
      inReplyTo: lead.message_id_header,
    });
    await db()
      .from("followups")
      .update({ status: "sent", sent_at: now(), gmail_message_id: res.id, error: null, updated_at: now() })
      .eq("id", f.id);
    return { sent: lead, failed: null };
  } catch (e) {
    await db().from("followups").update({ status: "failed", error: why(e), updated_at: now() }).eq("id", f.id);
    return { sent: null, failed: { ...lead, error: `Follow-up: ${why(e)}` } };
  }
}

// The app stopped in the middle of a send. Only Gmail knows if that email left, so Mayank must look.
async function releaseStuck(): Promise<void> {
  const patch = { status: "failed", error: MAYBE_SENT, updated_at: now() };
  const old = new Date(Date.now() - 10 * 60_000).toISOString();
  for (const { error } of await Promise.all((["leads", "followups"] as const).map((t) => db().from(t).update(patch).eq("status", "sending").lte("updated_at", old)))) if (error) throw new Error(`Queue error: ${error.message}`);
}

// Takes the send slot, if the spacing time has passed. The database updates the row only once,
// so two callers (cron and dashboard) can never both get the same slot.
async function claimSlot(): Promise<boolean> {
  const next = new Date(Date.now() + (45 + Math.floor(Math.random() * 46)) * 1000).toISOString();
  const { data, error } = await db().from("app_state").update({ value: next }).eq("key", "next_send_at").lte("value", now()).select("key");
  if (error) throw new Error(`Queue error: ${error.message}. Did you run supabase/migrations/002_deploy.sql?`);
  return Boolean(data?.length);
}

// Emails of today and the ones that leave right now. It reads "sending" first: a row that moves to "sent"
// between the two reads counts twice, never zero times.
async function overCap(): Promise<boolean> {
  let sending = 0;
  for (const t of ["leads", "followups"] as const) {
    const { count, error } = await db().from(t).select("id", { count: "exact", head: true }).eq("status", "sending");
    if (error) throw new Error(error.message);
    sending += count ?? 0;
  }
  return sending + (await sentToday()) > dailyCap();
}

// Moves one row to sending. "changed": it was cancelled, sent or changed in the meantime.
// "full": two sends at the same time wanted the last place of the day, so this one goes back.
async function claimRow(table: "leads" | "followups", id: string, updatedAt: string, from = "approved"): Promise<"ok" | "changed" | "full"> {
  const { data, error } = await db()
    .from(table)
    .update({ status: "sending", updated_at: now() })
    .eq("id", id)
    .eq("status", from)
    .eq("updated_at", updatedAt)
    .select("id");
  if (error) throw new Error(`Queue error: ${error.message}`);
  if (!data?.length) return "changed";
  if (!(await overCap().catch(() => true))) return "ok";
  await db().from(table).update({ status: from, updated_at: updatedAt }).eq("id", id).eq("status", "sending");
  return "full";
}

async function rejectLead(lead: Lead, blocked: string | null, errors: string[]) {
  // A blocked lead is skipped. An email with an error goes back to review, so Mayank can fix it.
  const patch = blocked
    ? { status: "skipped", error: `On the do-not-contact list: ${blocked}` }
    : { status: "drafted", error: `Not sent. ${errors.join(" ")}` };
  await db().from("leads").update({ ...patch, updated_at: now() }).eq("id", lead.id).eq("status", "approved");
}

async function rejectFollowup(f: Followup, blocked: string | null, errors: string[]) {
  const patch = blocked
    ? { status: "cancelled", error: `On the do-not-contact list: ${blocked}` }
    : { status: "drafted", error: `Not sent. ${errors.join(" ")}` };
  await db().from("followups").update({ ...patch, updated_at: now() }).eq("id", f.id).eq("status", "approved");
}

// The oldest approved first email that passes the gate and whose send window is open.
async function nextLead(blocklist: Blocklist): Promise<Lead | null> {
  const { data, error } = await db()
    .from("leads")
    .select("*")
    .eq("status", "approved")
    .is("sent_at", null)
    .order("approved_at", { ascending: true, nullsFirst: true })
    .order("updated_at", { ascending: true })
    .limit(200);
  if (error) throw new Error(`Queue error: ${error.message}`);
  for (const lead of data as Lead[]) {
    if (lead.send_after && Date.parse(lead.send_after) > Date.now()) continue; // Moved to a later day in the calendar.
    const blocked = blockedBy(blocklist, lead.email, lead.domain);
    if (!blocked && !windowOpen(recipientZone(lead.location, lead.domain))) continue; // First, because the checks below read the database.
    const errors = blocked ? [] : gateText({ sales: isSales(await campaignName(lead.campaign_id)), to: lead.email, subject: lead.subject, body: lead.body });
    const twin = blocked ? null : await sameAddress(lead, false);
    if (twin) await db().from("leads").update({ status: "skipped", error: twin, updated_at: now() }).eq("id", lead.id).eq("status", "approved");
    else if (blocked || errors.length) await rejectLead(lead, blocked, errors);
    else return lead;
  }
  return null;
}

// The oldest approved follow-up, only for a lead that was sent and has not replied or opted out.
async function nextFollowup(blocklist: Blocklist): Promise<Followup | null> {
  const { data, error } = await db()
    .from("followups")
    .select("*")
    .eq("status", "approved")
    .order("approved_at", { ascending: true, nullsFirst: true })
    .limit(200);
  if (error) throw new Error(`Queue error: ${error.message}`);
  for (const f of data as Followup[]) {
    const lead = await getLead(f.lead_id);
    if (lead.status !== "sent" || lead.deal_stage) continue;
    const blocked = blockedBy(blocklist, lead.email, lead.domain);
    if (!blocked && !windowOpen(recipientZone(lead.location, lead.domain))) continue;
    const errors = blocked
      ? []
      : gateText({ sales: isSales(await campaignName(lead.campaign_id)), to: lead.email, subject: lead.subject, body: f.body, followup: true });
    if (blocked || errors.length) await rejectFollowup(f, blocked, errors);
    else return f;
  }
  return null;
}

// Sends at most ONE approved email (a first email first, else a follow-up). It sends only when sending is
// not paused, the daily cap allows it, the recipient's send window is open, and the spacing time has passed.
// Call it often (cron every minute, on approve, open dashboard).
export async function processQueue(): Promise<{ sent: Lead | null; failed: Lead | null }> {
  const nothing = { sent: null, failed: null };
  await releaseStuck();
  if ((await pauseReason()) || (await sentToday()) >= dailyCap()) return nothing;
  const blocklist = await loadBlocklist();
  const lead = await nextLead(blocklist);
  const followup = lead ? null : await nextFollowup(blocklist);
  if (!lead && !followup) return nothing;
  // Without a working connection, approved emails stay approved and go out after the owner connects again.
  if (!(await gmailReady())) return nothing;
  if (!(await claimSlot())) return nothing;
  const claimed = lead ? await claimRow("leads", lead.id, lead.updated_at) : await claimRow("followups", followup!.id, followup!.updated_at);
  if (claimed !== "ok") return nothing;
  const out = lead ? await sendFirst(lead) : await sendFollowup(followup!);
  const who = out.sent ?? out.failed;
  if (who) await note("app", `${outcome(out)} the ${lead ? "email" : "follow-up"} to ${who.company || who.full_name}`);
  return out;
}

// ---- Send now -------------------------------------------------------------------------

export type SendItem = { kind: "lead" | "followup"; id: string; seen: string };
export type SendNowResult = { sent: string[]; problems: string[] };

// Mayank's "Send now" button. It ignores the office hours, the day in the calendar, and the 45-90 s spacing.
// It keeps everything that protects people and the Gmail account: the text checks, the do-not-contact list,
// pause, the bounce stop, the daily cap, and the claim that stops a double send. Claude has no way to call it.
export async function sendNow(items: SendItem[], gapMs = 1500): Promise<SendNowResult> {
  const out: SendNowResult = { sent: [], problems: [] };
  const paused = await pauseReason();
  if (paused) throw new Error(`Nothing was sent. Sending is stopped: ${paused} Click Resume sending first.`);
  if (!(await gmailReady())) throw new Error("Nothing was sent. Gmail is not connected. Click Connect Gmail first.");
  const blocklist = await loadBlocklist();
  for (const [i, item] of items.entries()) {
    try {
      if (out.sent.length) await new Promise((r) => setTimeout(r, gapMs));
      // You can press Pause while this runs.
      const stop = i ? await pauseReason() : null;
      if (stop || (await sentToday()) >= dailyCap()) {
        out.problems.push(`${items.length - i} not sent: ${stop ?? `the limit of ${dailyCap()} emails a day is reached.`}`);
        break;
      }
      const isLead = item.kind === "lead";
      let f: Followup | null = null;
      if (!isLead) {
        const { data, error } = await db().from("followups").select("*").eq("id", item.id).single();
        if (error) throw new Error(error.message);
        f = data as Followup;
      }
      const lead = await getLead(isLead ? item.id : f!.lead_id);
      const name = lead.company || lead.full_name || lead.email || "a lead";
      const row = f ?? lead;
      const fail = (why: string) => out.problems.push(`${name}: ${why}`);
      if (row.sent_at || !["drafted", "approved", "failed"].includes(row.status)) {
        fail(f ? `the follow-up is already ${f.status}.` : `it is in ${stageOf(lead)}.`);
        continue;
      }
      if (maybeSent(row)) {
        fail(MAYBE_SENT);
        continue;
      }
      if (Date.parse(row.updated_at) !== Date.parse(item.seen)) {
        fail("it changed since you looked at it. Read it again.");
        continue;
      }
      if (f && (lead.status !== "sent" || lead.deal_stage)) {
        fail("follow-ups go only to people who did not reply.");
        continue;
      }
      const blocked = blockedBy(blocklist, lead.email, lead.domain);
      const errors = blocked
        ? [`${blocked} is on the do-not-contact list.`]
        : gateText({ sales: isSales(await campaignName(lead.campaign_id)), to: lead.email, subject: lead.subject, body: f ? f.body : lead.body, followup: Boolean(f) });
      const twin = f ? null : await sameAddress(lead, false);
      if (twin) errors.unshift(twin);
      if (errors.length) {
        fail(errors.join(" "));
        continue;
      }
      const claim = await claimRow(isLead ? "leads" : "followups", item.id, row.updated_at, row.status);
      if (claim !== "ok") {
        fail(claim === "full" ? "another send took the last place of today's limit. Try again in a moment." : "something changed it a moment ago. Look at it again.");
        continue;
      }
      const r = f ? await sendFollowup(f) : await sendFirst(lead);
      await note(r.sent ? "you" : "app", `${outcome(r)} the ${f ? "follow-up" : "email"} to ${name}${r.sent ? " now" : ""}`);
      if (r.sent) out.sent.push(name);
      else fail(r.failed?.error ?? "Gmail did not accept it.");
    } catch (e) {
      out.problems.push(why(e)); // The emails before this one left, so the result must still show them.
    }
  }
  // The normal queue waits its usual time after this.
  if (out.sent.length) await db().from("app_state").update({ value: new Date(Date.now() + 60_000).toISOString() }).eq("key", "next_send_at");
  return out;
}

// ---- Reply check (needs gmail.metadata) ----------------------------------------------

const BOUNCE = /mailer-daemon|postmaster|mail delivery (sub)?system/i;

export type ReplyCheck = { checked: number; replied: string[]; bounced: string[]; skipped?: string };

// Looks at each sent thread: a message from anyone else means a reply (or a bounce).
// Then it stops automation for that lead: status replied/failed, and open follow-ups are cancelled.
export async function checkReplies(limit = 60): Promise<ReplyCheck> {
  const account = await connectedGmail();
  if (!canReadMetadata(account)) {
    return { checked: 0, replied: [], bounced: [], skipped: "Reconnect Gmail in the dashboard to allow the reply check." };
  }
  if (!(await gmailReady())) return { checked: 0, replied: [], bounced: [], skipped: "Nothing was checked. The Gmail connection ended. Click Connect again." };
  const me = account!.email.toLowerCase();
  const { data, error } = await db()
    .from("leads")
    .select("*")
    .eq("status", "sent")
    .not("gmail_thread_id", "is", null)
    .order("reply_checked_at", { ascending: true, nullsFirst: true })
    .limit(limit);
  if (error) throw new Error(error.message);
  const out: ReplyCheck = { checked: 0, replied: [], bounced: [] };
  let problem = "";
  for (const lead of data as Lead[]) {
    try {
      const msgs = await threadMessages(lead.gmail_thread_id!);
      out.checked++;
      const other = msgs.filter((m) => !m.from.toLowerCase().includes(me));
      const bounce = other.find((m) => BOUNCE.test(m.from));
      const replies = other.filter((m) => !BOUNCE.test(m.from));
      // A sent lead that still has a reply date: you moved it back, so that message (an auto-reply) does not count.
      const reply = replies[replies.findIndex((m) => m.date === Date.parse(lead.replied_at ?? "")) + 1];
      const patch: Partial<Lead> = { reply_checked_at: now() };
      if (reply) {
        Object.assign(patch, { status: "replied", replied_at: new Date(reply.date || Date.now()).toISOString() });
      } else if (bounce) {
        Object.assign(patch, { status: "failed", error: "Bounced: the address did not accept the email." });
      }
      if (reply || bounce) patch.updated_at = now(); // "Checked, no news" is not a change that the sheet must show.
      // You can move a lead while this runs. Your choice stays.
      const { data: hit } = await db().from("leads").update(patch).eq("id", lead.id).eq("status", "sent").select("id");
      if ((reply || bounce) && hit?.length) {
        if (reply) out.replied.push(`${lead.full_name} (${lead.company ?? lead.domain})`);
        else out.bounced.push(`${lead.full_name} (${lead.email})`);
        await note("app", reply ? `${lead.company || lead.full_name} replied` : `The email to ${lead.company || lead.full_name} bounced`);
        await db()
          .from("followups")
          .update({ status: "cancelled", updated_at: now() })
          .eq("lead_id", lead.id)
          .in("status", ["drafted", "approved"]);
      }
    } catch (e) {
      if (/Reconnect Gmail/.test(String(e))) throw e;
      problem = why(e); // One thread failed (for example, deleted). Check the rest.
    }
  }
  if (!out.checked && problem) out.skipped = `Nothing was checked. ${problem}`;
  return out;
}

// Runs the reply check at most every 30 minutes (from the queue tick).
export async function maybeCheckReplies(): Promise<ReplyCheck | null> {
  const key = "last_reply_check";
  const { data } = await db().from("app_state").select("value").eq("key", key).maybeSingle();
  if (data?.value && Date.now() - new Date(data.value as string).getTime() < 30 * 60_000) return null;
  await db().from("app_state").upsert({ key, value: now() });
  try {
    return await checkReplies();
  } catch {
    return null;
  }
}
