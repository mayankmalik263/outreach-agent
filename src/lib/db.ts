import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "./env";

export type LeadStatus =
  | "new"
  | "no_email"
  | "ready"
  | "drafted"
  | "approved"
  | "sending"
  | "sent"
  | "replied"
  | "skipped"
  | "do_not_contact"
  | "failed";

export type Lead = {
  id: string;
  campaign_id: string;
  full_name: string;
  first_name: string | null;
  last_name: string | null;
  title: string | null;
  company: string | null;
  domain: string | null;
  linkedin_url: string | null;
  location: string | null;
  apollo_id: string | null;
  email: string | null;
  email_source: string | null;
  research: string | null;
  status: LeadStatus;
  subject: string | null;
  body: string | null;
  gmail_message_id: string | null;
  gmail_thread_id: string | null;
  sent_at: string | null;
  approved_at: string | null;
  error: string | null;
  source: string | null;
  created_at: string;
  updated_at: string;
};

let client: SupabaseClient | null = null;

// Server-only client. It uses the service role key, so never import this file in client components.
export function db(): SupabaseClient {
  if (!client) {
    client = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
      auth: { persistSession: false },
    });
  }
  return client;
}

export async function campaignId(name: string): Promise<string> {
  const { data, error } = await db().from("campaigns").select("id").eq("name", name).single();
  if (error || !data) throw new Error(`Unknown campaign "${name}". Run supabase/schema.sql first.`);
  return data.id as string;
}

export async function updateLead(id: string, patch: Partial<Lead>): Promise<void> {
  const { error } = await db()
    .from("leads")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(`Could not update lead ${id}: ${error.message}`);
}

export async function getLead(id: string): Promise<Lead> {
  const { data, error } = await db().from("leads").select("*").eq("id", id).single();
  if (error || !data) throw new Error(`Lead ${id} not found.`);
  return data as Lead;
}
