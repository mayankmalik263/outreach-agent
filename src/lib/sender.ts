import { db, getLead, type Followup, type Lead } from "./db";
import { dailyCap } from "./env";
import { canReadMetadata, connectedGmail, sendEmail, threadMessages } from "./gmail";

// The daily cap resets at midnight in this time zone.
export function appTimeZone(): string {
  return process.env.APP_TZ || "Asia/Kolkata";
}

function startOfToday(): string {
  const tz = appTimeZone();
  const now = new Date();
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
  if (!error && typeof data === "number") return data;
  // Migration 003 not applied yet: count first emails only.
  const { count } = await db()
    .from("leads")
    .select("id", { count: "exact", head: true })
    .gte("sent_at", startOfToday());
  return count ?? 0;
}

export async function queueStatus(): Promise<{ waiting: number; nextSendAt: string | null }> {
  const [{ count }, followups, { data }] = await Promise.all([
    db().from("leads").select("id", { count: "exact", head: true }).eq("status", "approved"),
    db().from("followups").select("id", { count: "exact", head: true }).eq("status", "approved"),
    db().from("app_state").select("value").eq("key", "next_send_at").maybeSingle(),
  ]);
  return { waiting: (count ?? 0) + (followups.count ?? 0), nextSendAt: (data?.value as string) ?? null };
}

const now = () => new Date().toISOString();

async function sendFirst(lead: Lead): Promise<{ sent: Lead | null; failed: Lead | null }> {
  try {
    if (!lead.email || !lead.subject || !lead.body) throw new Error("Missing email, subject, or body.");
    const res = await sendEmail({ to: lead.email, subject: lead.subject, body: lead.body });
    const patch = {
      status: "sent",
      sent_at: now(),
      gmail_message_id: res.id,
      gmail_thread_id: res.threadId,
      message_id_header: res.messageId,
      error: null,
      updated_at: now(),
    };
    const first = await db().from("leads").update(patch).eq("id", lead.id).select("*").single();
    let updated = first.data;
    if (first.error && /message_id_header/.test(first.error.message)) {
      // Migration 003 not applied yet.
      const { message_id_header: _skip, ...old } = patch;
      void _skip;
      updated = (await db().from("leads").update(old).eq("id", lead.id).select("*").single()).data;
    }
    return { sent: updated as Lead, failed: null };
  } catch (e) {
    const { data: updated } = await db()
      .from("leads")
      .update({ status: "failed", error: String(e), updated_at: now() })
      .eq("id", lead.id)
      .select("*")
      .single();
    return { sent: null, failed: updated as Lead };
  }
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
    await db().from("followups").update({ status: "failed", error: String(e), updated_at: now() }).eq("id", f.id);
    return { sent: null, failed: { ...lead, error: `Follow-up: ${String(e)}` } };
  }
}

// Sends at most ONE approved email (a first email first, else a follow-up), if the spacing time
// has passed and the daily cap allows it. The database functions claim rows atomically,
// so cron and the dashboard never double-send. Call it often (cron every minute, on approve, open dashboard).
export async function processQueue(): Promise<{ sent: Lead | null; failed: Lead | null }> {
  const { data, error } = await db().rpc("claim_next_lead", { p_cap: dailyCap(), p_tz: appTimeZone() });
  if (error) throw new Error(`Queue error: ${error.message}. Did you run supabase/migrations/002_deploy.sql?`);
  const lead = (data as Lead[] | null)?.[0];
  if (lead) return sendFirst(lead);

  const fu = await db().rpc("claim_next_followup", { p_cap: dailyCap(), p_tz: appTimeZone() });
  const followup = (fu.data as Followup[] | null)?.[0];
  if (followup) return sendFollowup(followup);
  return { sent: null, failed: null };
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
  for (const lead of data as Lead[]) {
    try {
      const msgs = await threadMessages(lead.gmail_thread_id!);
      out.checked++;
      const other = msgs.filter((m) => !m.from.toLowerCase().includes(me));
      const bounce = other.find((m) => BOUNCE.test(m.from));
      const reply = other.find((m) => !BOUNCE.test(m.from));
      const patch: Partial<Lead> = { reply_checked_at: now() };
      if (reply) {
        Object.assign(patch, { status: "replied", replied_at: new Date(reply.date || Date.now()).toISOString() });
        out.replied.push(`${lead.full_name} (${lead.company ?? lead.domain})`);
      } else if (bounce) {
        Object.assign(patch, { status: "failed", error: "Bounced: the address did not accept the email." });
        out.bounced.push(`${lead.full_name} (${lead.email})`);
      }
      await db().from("leads").update({ ...patch, updated_at: now() }).eq("id", lead.id);
      if (reply || bounce) {
        await db()
          .from("followups")
          .update({ status: "cancelled", updated_at: now() })
          .eq("lead_id", lead.id)
          .in("status", ["drafted", "approved"]);
      }
    } catch (e) {
      if (/Reconnect Gmail/.test(String(e))) throw e;
      // One thread failed (for example, deleted). Check the rest.
    }
  }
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
