import { cookies } from "next/headers";
import { after } from "next/server";
import { maybeCheckReplies, processQueue } from "@/lib/sender";
import { readSession, safeEqual, SESSION_COOKIE } from "@/lib/session";

// Sends at most one approved email (first email or follow-up). Called every minute by Supabase cron
// (with the CRON_SECRET), and by the open dashboard (with your session).
export async function POST(request: Request) {
  const auth = request.headers.get("authorization") ?? "";
  const secret = process.env.CRON_SECRET;
  const byCron = Boolean(secret) && safeEqual(auth, `Bearer ${secret}`);
  const bySession = Boolean(readSession((await cookies()).get(SESSION_COOKIE)?.value));
  if (!byCron && !bySession) return Response.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const { sent, failed } = await processQueue();
    // Every 30 minutes at most: look for replies and bounces in sent threads.
    after(() => maybeCheckReplies().catch((e) => console.error("[replies]", e)));
    return Response.json({
      sent: sent ? { name: sent.full_name, email: sent.email } : null,
      failed: failed ? { name: failed.full_name, error: failed.error } : null,
    });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
