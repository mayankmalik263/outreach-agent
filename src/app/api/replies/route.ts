import { checkReplies } from "@/lib/sender";

// Dashboard "Check replies" button. The proxy allows only the signed-in owner.
export async function POST() {
  try {
    return Response.json(await checkReplies());
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
