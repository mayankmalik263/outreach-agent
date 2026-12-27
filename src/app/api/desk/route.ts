import { after } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { DeskAction, runDesk } from "@/lib/desk";
import { processQueue } from "@/lib/sender";
import { readSession, SESSION_COOKIE } from "@/lib/session";

// "Send now" sends several emails, one after the other.
export const maxDuration = 120;

// Every change that Mayank makes on the desk. Claude has no tool that calls this.
export async function POST(request: Request) {
  if (!readSession((await cookies()).get(SESSION_COOKIE)?.value)) return Response.json({ error: "Sign in first." }, { status: 401 });
  try {
    const result = await runDesk(DeskAction.parse(await request.json()));
    // Approve = send: try the queue right away. The checks and the send window still apply.
    if (result.approved) after(() => processQueue().catch((e) => console.error("[queue]", e)));
    return Response.json(result);
  } catch (e) {
    const error = e instanceof z.ZodError ? e.issues.map((i) => `${i.path.join(" ")}: ${i.message}`).join(". ") : e instanceof Error ? e.message : String(e);
    return Response.json({ error }, { status: 400 });
  }
}
