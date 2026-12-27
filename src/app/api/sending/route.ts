import { cookies } from "next/headers";
import { z } from "zod";
import { queueStatus, setPaused } from "@/lib/sender";
import { readSession, SESSION_COOKIE } from "@/lib/session";

// Dashboard: pause or resume the whole send queue. Claude has no tool for this.
export async function POST(request: Request) {
  if (!readSession((await cookies()).get(SESSION_COOKIE)?.value)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { paused } = z.object({ paused: z.boolean() }).parse(await request.json());
    await setPaused(paused);
    return Response.json(await queueStatus());
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
