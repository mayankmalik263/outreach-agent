import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "./env";
import { record, tracking } from "./tracker";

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

// Claude's tools must not move a lead out of these statuses. Only the owner and the send queue can.
export const LOCKED: readonly LeadStatus[] = ["approved", "sending", "sent", "replied", "do_not_contact"];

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
  problem_id: string | null;
  scanned_at: string | null;
  note: string | null;
  message_id_header: string | null;
  replied_at: string | null;
  reply_checked_at: string | null;
  // Migration 005.
  tags?: string[];
  my_notes?: string | null;
  deal_stage?: "call" | "proposal" | "won" | "lost" | null;
  send_after?: string | null;
  created_at: string;
  updated_at: string;
};

export type SourceKind = "page" | "job" | "review" | "stack" | "post";

export type LeadSource = {
  id: string;
  lead_id: string;
  ref: string;
  kind: SourceKind;
  url: string | null;
  title: string | null;
  excerpt: string;
  fetched_at: string;
};

export type Evidence = { source_id: string; quote: string };

export type Problem = {
  id: string;
  lead_id: string;
  task: string;
  trigger: string | null;
  evidence: Evidence[];
  confidence: "high" | "medium" | "low";
  est_volume: string | null;
  est_time_cost: string | null;
  fix: string;
  sample: string | null;
  category: string | null;
  chosen: boolean;
  rejected: boolean;
  created_at: string;
};

export type Followup = {
  id: string;
  lead_id: string;
  body: string;
  status: "drafted" | "approved" | "sending" | "sent" | "failed" | "cancelled";
  approved_at: string | null;
  sent_at: string | null;
  gmail_message_id: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
};

export type Sample = {
  id: string;
  lead_id: string;
  slug: string;
  title: string;
  content: string;
  views: number;
  last_viewed_at: string | null;
  created_at: string;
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

// A hint for the owner when a column or a table of the Daily desk is not there yet.
export const needsDesk = (message: string) => (/schema cache|does not exist/i.test(message) ? " Run supabase/migrations/005_daily_desk.sql in Supabase first." : "");

export async function updateLead(id: string, patch: Partial<Lead>): Promise<void> {
  const before = tracking() ? await getLead(id) : null;
  const { error } = await db()
    .from("leads")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(`Could not update lead ${id}: ${error.message}${needsDesk(error.message)}`);
  if (before) record({ table: "leads", id, before, after: patch });
}

export async function campaignName(id: string): Promise<string> {
  const { data, error } = await db().from("campaigns").select("name").eq("id", id).single();
  if (error || !data) throw new Error(`Unknown campaign id ${id}.`);
  return data.name as string;
}

export async function getLead(id: string): Promise<Lead> {
  const { data, error } = await db().from("leads").select("*").eq("id", id).single();
  if (error || !data) throw new Error(`Lead ${id} not found.`);
  return data as Lead;
}
