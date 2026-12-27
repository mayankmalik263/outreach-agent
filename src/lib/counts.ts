// The one place that counts leads for the chat. It uses the same rows and the same stages as the desk,
// so the chat and the screens always show the same numbers. Claude must never count a list by itself.
import { db, type Lead } from "./db";
import { dailyCap } from "./env";
import { isRemoved } from "./removed";
import { sentToday } from "./sender";
import { STAGES, stageOf, type Stage } from "./stages";

export type Counts = { review: number; approved: number; sentToday: number; cap: number; followups: number; total: number; stages: Partial<Record<Stage, number>> };

// The rows of the desk: the newest 1000 leads, without the removed ones.
export async function deskCounts(campaign?: string): Promise<Counts> {
  const [{ data, error }, { count }, sent] = await Promise.all([
    db().from("leads").select("*").order("created_at", { ascending: false }).limit(1000),
    db().from("followups").select("id", { count: "exact", head: true }).eq("status", "drafted"),
    sentToday(),
  ]);
  if (error) throw new Error(error.message);
  const leads = (data as Lead[]).filter((l) => !isRemoved(l) && (!campaign || l.campaign_id === campaign));
  const stages: Counts["stages"] = {};
  for (const s of STAGES) {
    const n = leads.filter((l) => stageOf(l) === s).length;
    if (n) stages[s] = n;
  }
  return { review: stages.Drafted ?? 0, approved: stages.Approved ?? 0, sentToday: sent, cap: dailyCap(), followups: count ?? 0, total: leads.length, stages };
}

// The names are the words on the screen.
export const countsForClaude = (c: Counts) => ({
  drafts_in_review: c.review,
  approved_not_sent_yet: c.approved,
  followup_drafts: c.followups,
  sent_today: c.sentToday,
  daily_cap: c.cap,
  all_leads: c.total,
  leads_by_stage: c.stages,
});
