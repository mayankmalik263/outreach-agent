import { listActivity } from "@/lib/activity";
import { db, type Followup, type Lead } from "@/lib/db";
import { dailyCap } from "@/lib/env";
import { dueFollowups, loadSteps } from "@/lib/followups";
import { canReadMetadata, connectedGmail, gmailExpired } from "@/lib/gmail";
import { buildPlan, planDays } from "@/lib/plan";
import { isRemoved } from "@/lib/removed";
import { queueStatus, sentToday } from "@/lib/sender";
import { replyStats } from "@/lib/stats";

// A short code of the newest changes. The desk asks every 5 seconds, so most answers must be small.
// The minute is part of it: the daily count and the send times change without a new row.
async function version(): Promise<string> {
  const newest = async (table: string, column: string) => {
    const { data, count } = await db().from(table).select(column, { count: "exact" }).order(column, { ascending: false }).limit(1);
    return `${count ?? 0}:${(data?.[0] as unknown as Record<string, string> | undefined)?.[column] ?? ""}`;
  };
  const parts = await Promise.all([newest("leads", "updated_at"), newest("followups", "updated_at"), newest("activity", "created_at"), newest("samples", "last_viewed_at")]);
  return [...parts, Math.floor(Date.now() / 60_000)].join("|");
}

export async function GET(request: Request) {
  try {
    const v = await version();
    if (new URL(request.url).searchParams.get("v") === v) return Response.json({ same: true });
    const [{ data: leads, error }, { data: campaigns }, gmail, sent, queue, expired] = await Promise.all([
      db().from("leads").select("*").order("created_at", { ascending: false }).limit(1000),
      db().from("campaigns").select("id, name").order("name"),
      connectedGmail(),
      sentToday(),
      queueStatus(),
      gmailExpired(),
    ]);
    if (error) throw new Error(error.message);
    const shown = ((leads ?? []) as Lead[]).filter((l) => !isRemoved(l));
    const problemIds = shown.map((l) => l.problem_id).filter(Boolean) as string[];
    // These tables come from migrations 003 and 005. Without them, the sheet still works.
    const [problems, followups, samples, stats, activity, views, templates, steps, due] = await Promise.all([
      problemIds.length ? db().from("lead_problems").select("id, task, confidence, category, evidence").in("id", problemIds) : Promise.resolve({ data: [] }),
      db().from("followups").select("*").neq("status", "cancelled").order("created_at", { ascending: false }).limit(500),
      db().from("samples").select("lead_id, slug, title, views, last_viewed_at"),
      replyStats().catch(() => null),
      listActivity(),
      db().from("saved_views").select("*").order("created_at"),
      db().from("templates").select("*").order("name"),
      loadSteps(),
      dueFollowups().catch(() => []),
    ]);
    const open = (followups.data ?? []) as Followup[];
    return Response.json({
      v,
      deskReady: activity !== null,
      leads: shown,
      removedCount: (leads ?? []).length - shown.length,
      campaigns,
      problems: problems.data ?? [],
      followups: open,
      samples: samples.data ?? [],
      stats,
      activity: activity ?? [],
      views: views.data ?? [],
      templates: templates.data ?? [],
      steps,
      due: due.map((l) => ({ id: l.id, days: l.working_days, number: l.followup_number })),
      plan: buildPlan(shown, open, sent),
      planDays: planDays(),
      gmail: gmail ? gmail.email : null,
      gmailExpired: expired,
      gmailCanRead: canReadMetadata(gmail),
      sentToday: sent,
      dailyCap: dailyCap(),
      ownerName: (process.env.SENDER_NAME || "").split(" ")[0] || null,
      queue,
    });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
