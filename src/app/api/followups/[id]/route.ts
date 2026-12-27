import { after } from "next/server";
import { z } from "zod";
import { campaignName, db, getLead, type Followup } from "@/lib/db";
import { blockedBy, gateText, loadBlocklist } from "@/lib/gate";
import { processQueue } from "@/lib/sender";
import { isSales } from "@/lib/style";

// Dashboard: edit, approve (= send in the same thread), or cancel a follow-up. Claude cannot do this.
const Patch = z.object({
  body: z.string().min(20).max(1500).optional(),
  status: z.enum(["drafted", "approved", "cancelled"]).optional(),
});

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const patch = Patch.parse(await request.json());
    const { data, error } = await db().from("followups").select("*").eq("id", id).single();
    if (error || !data) return Response.json({ error: "Follow-up not found." }, { status: 404 });
    const f = data as Followup;
    if (["sent", "sending"].includes(f.status)) return Response.json({ error: "This follow-up is already sent." }, { status: 409 });
    if (patch.status === "approved") {
      const lead = await getLead(f.lead_id);
      if (lead.status !== "sent") {
        return Response.json({ error: `The lead is ${lead.status}. Follow-ups go only to sent leads with no reply.` }, { status: 409 });
      }
      const blocked = blockedBy(await loadBlocklist(), lead.email, lead.domain);
      if (blocked) return Response.json({ error: `Not approved: ${blocked} is on the do-not-contact list.` }, { status: 409 });
      const errors = gateText({ sales: isSales(await campaignName(lead.campaign_id)), to: lead.email, subject: lead.subject, body: patch.body ?? f.body, followup: true });
      if (errors.length) return Response.json({ error: `Not approved. ${errors.join(" ")}` }, { status: 400 });
    }
    const now = new Date().toISOString();
    const { data: updated, error: upErr } = await db()
      .from("followups")
      .update({ ...patch, error: null, updated_at: now, ...(patch.status === "approved" ? { approved_at: now } : {}) })
      .eq("id", id)
      .select("*")
      .single();
    if (upErr) throw new Error(upErr.message);
    if (patch.status === "approved") after(() => processQueue().catch((e) => console.error("[queue]", e)));
    return Response.json(updated);
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
