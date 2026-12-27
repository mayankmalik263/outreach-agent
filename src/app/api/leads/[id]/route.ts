import { after } from "next/server";
import { z } from "zod";
import { campaignName, db, getLead, updateLead } from "@/lib/db";
import { blockedBy, gateText, loadBlocklist } from "@/lib/gate";
import { listProblems, rejectChosenProblem } from "@/lib/problems";
import { loadSources } from "@/lib/scan";
import { processQueue } from "@/lib/sender";
import { isSales } from "@/lib/style";

// Evidence for the dashboard: problem cards, sources, follow-ups, and samples of one lead.
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const [lead, problems, sources, followups, samples] = await Promise.all([
      getLead(id),
      listProblems(id).catch(() => []),
      loadSources(id).catch(() => []),
      db().from("followups").select("*").eq("lead_id", id).order("created_at"),
      db().from("samples").select("slug, title, views, last_viewed_at, created_at").eq("lead_id", id),
    ]);
    return Response.json({ lead, problems, sources, followups: followups.data ?? [], samples: samples.data ?? [] });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}

// What you can change from the dashboard. Approving is only possible here, never from Claude.
const Patch = z.object({
  subject: z.string().min(3).max(120).optional(),
  body: z.string().min(20).max(3000).optional(),
  status: z.enum(["drafted", "approved", "skipped", "do_not_contact", "replied"]).optional(),
  action: z.enum(["wrong_problem"]).optional(),
});

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const { action, ...patch } = Patch.parse(await request.json());
    const lead = await getLead(id);

    if (action === "wrong_problem") {
      if (!["drafted", "ready"].includes(lead.status)) {
        return Response.json({ error: "Only a draft that is not sent can go back to Claude." }, { status: 409 });
      }
      await rejectChosenProblem(id);
      return Response.json(await getLead(id));
    }

    if (["sent", "sending"].includes(lead.status) && (patch.subject || patch.body || patch.status === "approved")) {
      return Response.json({ error: "This email is already sent." }, { status: 409 });
    }
    if (patch.status === "approved") {
      // The queue runs the same check again when it sends.
      const blocked = blockedBy(await loadBlocklist(), lead.email, lead.domain);
      if (blocked) return Response.json({ error: `Not approved: ${blocked} is on the do-not-contact list.` }, { status: 409 });
      const errors = gateText({ sales: isSales(await campaignName(lead.campaign_id)), to: lead.email, subject: patch.subject ?? lead.subject, body: patch.body ?? lead.body });
      if (errors.length) return Response.json({ error: `Not approved. ${errors.join(" ")}` }, { status: 400 });
    }
    const approving = patch.status === "approved";
    const stopping = patch.status === "replied" || patch.status === "do_not_contact";
    await updateLead(id, {
      ...patch,
      error: null,
      ...(approving ? { approved_at: new Date().toISOString() } : {}),
      ...(patch.status === "replied" ? { replied_at: new Date().toISOString() } : {}),
    });
    // A reply or an opt-out stops the follow-up for this lead.
    if (stopping) {
      await db().from("followups").update({ status: "cancelled", updated_at: new Date().toISOString() })
        .eq("lead_id", id).in("status", ["drafted", "approved"]);
    }
    // Approve = send: try the queue right away. If the spacing time has not passed,
    // the cron job or the open dashboard sends it within about a minute.
    if (approving) after(() => processQueue().catch((e) => console.error("[queue]", e)));
    return Response.json(await getLead(id));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
