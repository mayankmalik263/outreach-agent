import { leadActivity } from "@/lib/activity";
import { db, getLead } from "@/lib/db";
import { approvalErrors } from "@/lib/desk";
import { listProblems } from "@/lib/problems";
import { loadSources } from "@/lib/scan";

// One lead for the desk: problem cards, sources, follow-ups, samples, history, and the result of the send checks.
// All changes go through /api/desk.
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const lead = await getLead(id);
    const [problems, sources, followups, samples, activity, checks] = await Promise.all([
      listProblems(id).catch(() => []),
      loadSources(id).catch(() => []),
      db().from("followups").select("*").eq("lead_id", id).order("created_at"),
      db().from("samples").select("slug, title, views, last_viewed_at, created_at").eq("lead_id", id),
      leadActivity(id),
      lead.body ? approvalErrors(lead) : Promise.resolve([]),
    ]);
    return Response.json({ lead, problems, sources, followups: followups.data ?? [], samples: samples.data ?? [], activity, checks });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
