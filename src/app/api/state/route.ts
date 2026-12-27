import { db } from "@/lib/db";
import { dailyCap } from "@/lib/env";
import { canReadMetadata, connectedGmail } from "@/lib/gmail";
import { queueStatus, sentToday } from "@/lib/sender";
import { replyStats } from "@/lib/stats";

export async function GET() {
  try {
    const [{ data: leads, error }, { data: campaigns }, gmail, sent, queue] = await Promise.all([
      db().from("leads").select("*").order("updated_at", { ascending: false }).limit(500),
      db().from("campaigns").select("id, name"),
      connectedGmail(),
      sentToday(),
      queueStatus(),
    ]);
    if (error) throw new Error(error.message);
    const problemIds = (leads ?? []).map((l) => l.problem_id).filter(Boolean);
    // These tables come from migration 003. Without it, the dashboard still works.
    const [problems, followups, samples, stats] = await Promise.all([
      problemIds.length
        ? db().from("lead_problems").select("id, task, confidence, category, est_time_cost, fix, sample").in("id", problemIds)
        : Promise.resolve({ data: [] }),
      db().from("followups").select("*").neq("status", "cancelled").order("created_at", { ascending: false }).limit(200),
      db().from("samples").select("lead_id, slug, title, views, last_viewed_at"),
      replyStats().catch(() => null),
    ]);
    return Response.json({
      leads,
      campaigns,
      problems: problems.data ?? [],
      followups: followups.data ?? [],
      samples: samples.data ?? [],
      stats,
      gmail: gmail ? gmail.email : null,
      gmailCanRead: canReadMetadata(gmail),
      sentToday: sent,
      dailyCap: dailyCap(),
      ownerName: (process.env.SENDER_NAME || "").split(" ")[0] || null,
      ownerInitials: (process.env.SENDER_NAME || "").split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || null,
      queueWaiting: queue.waiting,
      nextSendAt: queue.nextSendAt,
      outsideWindow: queue.outsideWindow,
      windowOpensAt: queue.windowOpensAt,
      paused: queue.paused,
    });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
