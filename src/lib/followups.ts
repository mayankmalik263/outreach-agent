// Follow-ups: one short note in the same Gmail thread, a few working days after the first email.
import { db, getLead, type Followup, type Lead } from "./db";
import { checkFollowup } from "./style";

// Counts Monday–Friday days between two dates.
export function workingDaysBetween(from: Date, to: Date): number {
  let days = 0;
  const d = new Date(from);
  while (d < to) {
    d.setDate(d.getDate() + 1);
    const day = d.getDay();
    if (d <= to && day !== 0 && day !== 6) days++;
  }
  return days;
}

// Sent leads with no reply and no follow-up yet, sent at least `days` working days ago.
export async function dueFollowups(days = 4): Promise<Array<Lead & { working_days: number }>> {
  const [{ data: leads, error }, { data: fus }] = await Promise.all([
    db().from("leads").select("*").eq("status", "sent").not("gmail_thread_id", "is", null).order("sent_at"),
    db().from("followups").select("lead_id, status"),
  ]);
  if (error) throw new Error(error.message);
  const has = new Set((fus ?? []).filter((f) => f.status !== "cancelled" && f.status !== "failed").map((f) => f.lead_id));
  const today = new Date();
  return (leads as Lead[])
    .filter((l) => l.sent_at && !has.has(l.id))
    .map((l) => ({ ...l, working_days: workingDaysBetween(new Date(l.sent_at!), today) }))
    .filter((l) => l.working_days >= days);
}

export async function saveFollowup(leadId: string, body: string): Promise<{ followup: Followup; warnings: string[] }> {
  const lead = await getLead(leadId);
  if (lead.status !== "sent") throw new Error(`Lead status is ${lead.status}. Only sent leads with no reply get a follow-up.`);
  if (!lead.gmail_thread_id) throw new Error("The first email has no Gmail thread ID.");
  const { data: done } = await db().from("followups").select("id").eq("lead_id", leadId).eq("status", "sent").limit(1);
  if (done?.length) throw new Error("This lead already got a follow-up. The rules allow one.");
  const check = checkFollowup(body);
  if (check.errors.length) throw new Error(check.errors.join(" "));
  // Replace an open draft, if there is one.
  await db().from("followups").delete().eq("lead_id", leadId).eq("status", "drafted");
  const { data, error } = await db().from("followups").insert({ lead_id: leadId, body: body.trim() }).select("*").single();
  if (error) throw new Error(`Could not save the follow-up: ${error.message}`);
  return { followup: data as Followup, warnings: check.warnings };
}
