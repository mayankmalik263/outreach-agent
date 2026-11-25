import { after } from "next/server";
import { z } from "zod";
import { getLead, updateLead } from "@/lib/db";
import { processQueue } from "@/lib/sender";

// What you can change from the dashboard. Approving is only possible here, never from Claude.
const Patch = z.object({
  subject: z.string().min(3).max(120).optional(),
  body: z.string().min(20).max(3000).optional(),
  status: z.enum(["drafted", "approved", "skipped", "do_not_contact", "replied"]).optional(),
});

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const patch = Patch.parse(await request.json());
    const lead = await getLead(id);
    if (["sent", "sending"].includes(lead.status) && (patch.subject || patch.body || patch.status === "approved")) {
      return Response.json({ error: "This email is already sent." }, { status: 409 });
    }
    if (patch.status === "approved" && (!lead.email || !(patch.subject ?? lead.subject) || !(patch.body ?? lead.body))) {
      return Response.json({ error: "A lead needs an email, a subject, and a body before approval." }, { status: 400 });
    }
    const approving = patch.status === "approved";
    await updateLead(id, { ...patch, error: null, ...(approving ? { approved_at: new Date().toISOString() } : {}) });
    // Approve = send: try the queue right away. If the spacing time has not passed,
    // the cron job or the open dashboard sends it within about a minute.
    if (approving) after(() => processQueue().catch((e) => console.error("[queue]", e)));
    return Response.json(await getLead(id));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
