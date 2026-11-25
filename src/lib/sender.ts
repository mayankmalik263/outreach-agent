import { db, type Lead } from "./db";
import { dailyCap } from "./env";
import { sendEmail } from "./gmail";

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

export async function sentToday(): Promise<number> {
  const { count } = await db()
    .from("leads")
    .select("id", { count: "exact", head: true })
    .gte("sent_at", startOfToday());
  return count ?? 0;
}

export async function queueStatus(): Promise<{ waiting: number; nextSendAt: string | null }> {
  const [{ count }, { data }] = await Promise.all([
    db().from("leads").select("id", { count: "exact", head: true }).eq("status", "approved"),
    db().from("app_state").select("value").eq("key", "next_send_at").maybeSingle(),
  ]);
  return { waiting: count ?? 0, nextSendAt: (data?.value as string) ?? null };
}

// Sends at most ONE approved email, if the spacing time has passed and the daily cap allows it.
// The database function claims the lead atomically, so cron and the dashboard never double-send.
// Call it often (every minute from cron, on approve, and from the open dashboard).
export async function processQueue(): Promise<{ sent: Lead | null; failed: Lead | null }> {
  const { data, error } = await db().rpc("claim_next_lead", { p_cap: dailyCap(), p_tz: appTimeZone() });
  if (error) throw new Error(`Queue error: ${error.message}. Did you run supabase/migrations/002_deploy.sql?`);
  const lead = (data as Lead[] | null)?.[0];
  if (!lead) return { sent: null, failed: null };

  try {
    if (!lead.email || !lead.subject || !lead.body) throw new Error("Missing email, subject, or body.");
    const res = await sendEmail({ to: lead.email, subject: lead.subject, body: lead.body });
    const { data: updated } = await db()
      .from("leads")
      .update({
        status: "sent",
        sent_at: new Date().toISOString(),
        gmail_message_id: res.id,
        gmail_thread_id: res.threadId,
        error: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", lead.id)
      .select("*")
      .single();
    return { sent: updated as Lead, failed: null };
  } catch (e) {
    const { data: updated } = await db()
      .from("leads")
      .update({ status: "failed", error: String(e), updated_at: new Date().toISOString() })
      .eq("id", lead.id)
      .select("*")
      .single();
    return { sent: null, failed: updated as Lead };
  }
}
