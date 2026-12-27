// Reply rate by problem category and by confidence, so Mayank sees which problems get answers.
import { db } from "./db";

type Row = { group: string; sent: number; replied: number; rate: string };

function table(map: Map<string, { sent: number; replied: number }>): Row[] {
  return [...map.entries()]
    .map(([group, v]) => ({ group, ...v, rate: v.sent ? `${Math.round((v.replied / v.sent) * 100)}%` : "-" }))
    .sort((a, b) => b.sent - a.sent);
}

export async function replyStats() {
  const { data: leads, error } = await db()
    .from("leads")
    .select("id, status, problem_id, campaign_id, sent_at")
    .in("status", ["sent", "replied"])
    .not("sent_at", "is", null); // A lead you met without an email is not a reply.
  if (error) throw new Error(error.message);
  const ids = (leads ?? []).map((l) => l.problem_id).filter(Boolean) as string[];
  const { data: problems } = ids.length
    ? await db().from("lead_problems").select("id, category, confidence").in("id", ids)
    : { data: [] as { id: string; category: string | null; confidence: string }[] };
  const { data: campaigns } = await db().from("campaigns").select("id, name");
  const { count: followupsSent } = await db().from("followups").select("id", { count: "exact", head: true }).eq("status", "sent");
  const { data: views } = await db().from("samples").select("views");
  const byId = new Map((problems ?? []).map((p) => [p.id, p]));
  const campaignName = new Map((campaigns ?? []).map((c) => [c.id, c.name]));

  const byCategory = new Map<string, { sent: number; replied: number }>();
  const byConfidence = new Map<string, { sent: number; replied: number }>();
  const byCampaign = new Map<string, { sent: number; replied: number }>();
  for (const l of leads ?? []) {
    const p = l.problem_id ? byId.get(l.problem_id) : undefined;
    const replied = l.status === "replied" ? 1 : 0;
    for (const [map, key] of [
      [byCategory, p?.category ?? "(no problem card)"],
      [byConfidence, p?.confidence ?? "(no problem card)"],
      [byCampaign, campaignName.get(l.campaign_id) ?? "?"],
    ] as const) {
      const cur = map.get(key) ?? { sent: 0, replied: 0 };
      cur.sent++;
      cur.replied += replied;
      map.set(key, cur);
    }
  }
  const total = (leads ?? []).length;
  const replied = (leads ?? []).filter((l) => l.status === "replied").length;
  return {
    total_sent: total,
    total_replied: replied,
    reply_rate: total ? `${Math.round((replied / total) * 100)}%` : "-",
    followups_sent: followupsSent ?? 0,
    sample_views: (views ?? []).reduce((n, s) => n + (s.views ?? 0), 0),
    by_campaign: table(byCampaign),
    by_category: table(byCategory),
    by_confidence: table(byConfidence),
  };
}
