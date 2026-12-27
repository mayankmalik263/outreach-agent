import { restoreLeads } from "@/lib/removed";

// Dashboard "Put them back" button. The proxy allows only the signed-in owner.
export async function POST() {
  try {
    return Response.json(await restoreLeads());
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
