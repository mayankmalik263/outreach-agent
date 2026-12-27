// Follow-ups: up to three short notes in the same Gmail thread, a few working days apart (sequence_steps).
import { db, getLead, type Followup, type Lead } from "./db";
import { maybeSent } from "./stages";
import { record } from "./tracker";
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

export type Step = { step: number; days: number; enabled: boolean };

// The steps that are on, in order. Before migration 005 there is one follow-up after 4 working days.
export async function loadSteps(): Promise<Step[]> {
  const { data, error } = await db().from("sequence_steps").select("*").order("step");
  return error || !data?.length ? [{ step: 1, days: 4, enabled: true }] : (data as Step[]);
}

export type DueLead = Lead & { working_days: number; followup_number: number };

// Sent leads with no reply and no open follow-up (a failed one is open: it waits in Follow-ups), where the next step of the sequence is due.
// `days` replaces the wait before the first follow-up.
export async function dueFollowups(days?: number): Promise<DueLead[]> {
  const [{ data: leads, error }, { data: fus }, steps] = await Promise.all([
    db().from("leads").select("*").eq("status", "sent").not("gmail_thread_id", "is", null).order("sent_at"),
    db().from("followups").select("lead_id, status, sent_at, updated_at, error"),
    loadSteps(),
  ]);
  if (error) throw new Error(error.message);
  const on = steps.filter((s) => s.enabled);
  const today = new Date();
  return (leads as Lead[]).flatMap((l) => {
    const own = (fus ?? []).filter((f) => f.lead_id === l.id);
    if (!l.sent_at || l.deal_stage || own.some((f) => ["drafted", "approved", "sending", "failed"].includes(f.status))) return [];
    // A follow-up that you dropped uses its step too, so it does not come back the same day.
    const done = own.filter((f) => f.status === "sent" || f.status === "cancelled");
    const next = on[done.length];
    if (!next) return [];
    const last = [l.sent_at, ...done.map((f) => (f.sent_at ?? f.updated_at) as string)].sort().at(-1)!;
    const working_days = workingDaysBetween(new Date(last), today);
    return working_days >= (done.length ? next.days : days ?? next.days) ? [{ ...l, working_days, followup_number: done.length + 1 }] : [];
  });
}

export async function saveFollowup(leadId: string, body: string): Promise<{ followup: Followup; warnings: string[] }> {
  const lead = await getLead(leadId);
  if (lead.status !== "sent") throw new Error(`Lead status is ${lead.status}. Only sent leads with no reply get a follow-up.`);
  if (!lead.gmail_thread_id) throw new Error("The first email has no Gmail thread ID.");
  const { data: own } = await db().from("followups").select("*").eq("lead_id", leadId);
  if (own?.some(maybeSent)) throw new Error("The last follow-up was maybe sent. Mayank must look in Gmail first.");
  const done = own?.filter((f) => f.status === "sent");
  const allowed = (await loadSteps()).filter((x) => x.enabled).length;
  if ((done?.length ?? 0) >= allowed) throw new Error(`This lead already got ${done?.length ?? 0} follow-up(s). The sequence allows ${allowed}.`);
  const check = checkFollowup(body);
  if (check.errors.length) throw new Error(check.errors.join(" "));
  // An open draft (or a failed one) gets the new text and keeps its row, so text that Mayank types in it is not lost.
  const old = own?.find((f) => f.status === "drafted" || f.status === "failed");
  const text = { body: body.trim(), status: "drafted", error: null };
  const { data, error } = old
    ? await db().from("followups").update({ ...text, updated_at: new Date().toISOString() }).eq("id", old.id).eq("updated_at", old.updated_at).select("*").maybeSingle()
    : await db().from("followups").insert({ lead_id: leadId, body: text.body }).select("*").single();
  if (error) throw new Error(`Could not save the follow-up: ${error.message}`);
  if (!data) throw new Error("This follow-up changed a moment ago, so nothing was saved. Look at it first.");
  record({ table: "followups", id: data.id, before: old ?? null, after: old ? text : { status: data.status } });
  return { followup: data as Followup, warnings: check.warnings };
}
