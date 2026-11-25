import { db } from "@/lib/db";
import { dailyCap } from "@/lib/env";
import { connectedGmail } from "@/lib/gmail";
import { queueStatus, sentToday } from "@/lib/sender";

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
    return Response.json({
      leads,
      campaigns,
      gmail: gmail ? gmail.email : null,
      sentToday: sent,
      dailyCap: dailyCap(),
      queueWaiting: queue.waiting,
      nextSendAt: queue.nextSendAt,
    });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
