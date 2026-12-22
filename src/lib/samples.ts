// Free sample pages: a small result made from public data, shown at /s/<slug> (public, no sign-in).
import { randomBytes } from "node:crypto";
import { db, getLead, type Sample } from "./db";
import { appUrl } from "./gmail";

export const sampleUrl = (slug: string) => `${appUrl()}/s/${slug}`;

export async function saveSample(leadId: string, title: string, content: string): Promise<Sample & { url: string }> {
  await getLead(leadId);
  const slug = randomBytes(6).toString("base64url").toLowerCase().replace(/[^a-z0-9]/g, "x");
  const { data, error } = await db()
    .from("samples")
    .insert({ lead_id: leadId, slug, title: title.trim(), content: content.trim() })
    .select("*")
    .single();
  if (error) throw new Error(`Could not save the sample: ${error.message}`);
  const s = data as Sample;
  return { ...s, url: sampleUrl(s.slug) };
}

// Returns the sample, or null for an unknown slug. It counts a view only when count is true
// (the page sets count to false for the owner, so Mayank's own checks do not count).
export async function viewSample(slug: string, count = true): Promise<Sample | null> {
  if (!/^[a-z0-9]{4,20}$/.test(slug)) return null;
  if (!count) {
    const { data } = await db().from("samples").select("*").eq("slug", slug).maybeSingle();
    return (data as Sample | null) ?? null;
  }
  const { data } = await db().rpc("view_sample", { p_slug: slug });
  return ((data as Sample[] | null) ?? [])[0] ?? null;
}
