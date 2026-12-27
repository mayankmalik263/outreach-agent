// "Remove the old emails": hides unsent leads from the lists and cancels their emails.
// Nothing is deleted. The app must remember these people, so it does not find and email them again.
// Sent, replied and do-not-contact leads never change.
import { db, type Lead } from "./db";
import { record } from "./tracker";

export const MARK = "Removed by you. Was: ";
const REMOVABLE = ["new", "ready", "no_email", "drafted", "approved", "skipped", "failed"];

export const isRemoved = (l: { status: string; error: string | null }) => l.status === "skipped" && Boolean(l.error?.startsWith(MARK));

async function inBatches<T>(items: T[], run: (item: T) => Promise<boolean>): Promise<number> {
  let done = 0;
  for (let i = 0; i < items.length; i += 20) done += (await Promise.all(items.slice(i, i + 20).map(run))).filter(Boolean).length;
  return done;
}

export async function removeLeads(opts: { campaignId?: string; leadIds?: string[] }): Promise<{ removed: number; approved_cancelled: number; followups_cancelled: number }> {
  // A lead with a sent date had a first email (a bounce, for example). The bounce stop needs it.
  let q = db().from("leads").select("*").in("status", REMOVABLE).is("sent_at", null).limit(1000);
  if (opts.campaignId) q = q.eq("campaign_id", opts.campaignId);
  if (opts.leadIds) q = q.in("id", opts.leadIds);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const leads = (data as Lead[]).filter((l) => !isRemoved(l));
  const now = new Date().toISOString();
  let approved = 0;
  const removed = await inBatches(leads, async (l) => {
    const after = { status: "skipped", error: `${MARK}${l.status}.${l.error ? ` ${l.error}` : ""}` };
    const { data: hit, error: e } = await db()
      .from("leads")
      .update({ ...after, updated_at: now })
      .eq("id", l.id)
      .eq("status", l.status) // The queue may have taken it in the meantime.
      .select("id");
    if (e) throw new Error(e.message);
    if (hit?.length && l.status === "approved") approved++;
    if (hit?.length) record({ table: "leads", id: l.id, before: l, after });
    return Boolean(hit?.length);
  });

  // Follow-ups that wait for review or for the queue. Their leads stay in Sent.
  const { data: open, error: e2 } = await db().from("followups").select("id, lead_id, status").in("status", ["drafted", "approved"]);
  if (e2) throw new Error(e2.message);
  let followups = open ?? [];
  if (opts.leadIds) followups = followups.filter((f) => opts.leadIds!.includes(f.lead_id));
  if (opts.campaignId && followups.length) {
    const { data: parents } = await db().from("leads").select("id").eq("campaign_id", opts.campaignId).in("id", followups.map((f) => f.lead_id));
    const ids = new Set((parents ?? []).map((p) => p.id));
    followups = followups.filter((f) => ids.has(f.lead_id));
  }
  const cancelled = await inBatches(followups, async (f) => {
    const { data: hit } = await db().from("followups").update({ status: "cancelled", updated_at: now }).eq("id", f.id).eq("status", f.status).select("id");
    if (hit?.length) record({ table: "followups", id: f.id, before: { status: f.status }, after: { status: "cancelled" } });
    return Boolean(hit?.length);
  });
  return { removed, approved_cancelled: approved, followups_cancelled: cancelled };
}

// Puts removed leads back. An email that was approved comes back as a draft, so it needs a new approval.
export async function restoreLeads(): Promise<{ restored: number }> {
  const { data, error } = await db().from("leads").select("*").eq("status", "skipped").limit(1000);
  if (error) throw new Error(error.message);
  const restored = await inBatches((data as Lead[]).filter(isRemoved), async (l) => {
    const [, was, reason] = l.error!.slice(MARK.length).match(/^(\w+)\.(?: ([\s\S]*))?$/) ?? [];
    const status = was === "approved" ? "drafted" : REMOVABLE.includes(was) ? was : "skipped";
    const { data: hit, error: e } = await db()
      .from("leads")
      .update({ status, error: reason ?? null, updated_at: new Date().toISOString() })
      .eq("id", l.id)
      .eq("status", "skipped")
      .select("id");
    if (e) throw new Error(e.message);
    return Boolean(hit?.length);
  });
  return { restored };
}
