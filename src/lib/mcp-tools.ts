// The tools Claude uses. Shared by the local stdio server (mcp/server.mts)
// and the deployed HTTP endpoint (src/app/api/mcp/route.ts).
// Claude can NOT approve or send emails. Only Mayank approves, in the dashboard.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { campaignId, db, getLead, updateLead, type Lead } from "./db";
import { dailyCap } from "./env";
import { findEmail, researchCompany, saveLeads, searchPeople } from "./leads";
import { writingBrief } from "./brief";
import { queueStatus, sentToday } from "./sender";

const campaignEnum = z.enum(["internship", "crm-sales"]);
const statusEnum = z.enum([
  "new", "no_email", "ready", "drafted", "approved", "sending", "sent", "replied", "skipped", "do_not_contact", "failed",
]);

function text(value: unknown) {
  return { content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] };
}

function short(l: Lead) {
  return {
    id: l.id,
    name: l.full_name,
    title: l.title,
    company: l.company,
    domain: l.domain,
    email: l.email,
    status: l.status,
    research: l.research,
    subject: l.subject,
    error: l.error,
  };
}

export function registerTools(server: McpServer, opts: { dashboardUrl: string; beforeCall?: () => void }) {
  async function safe<T>(fn: () => Promise<T>) {
    opts.beforeCall?.();
    try {
      return text(await fn());
    } catch (e) {
      return { ...text(`Error: ${e instanceof Error ? e.message : String(e)}`), isError: true };
    }
  }

  server.registerTool(
    "get_writing_brief",
    {
      title: "Get writing brief",
      description:
        "Read this FIRST, before writing any email. Returns Mayank's facts, the core pitch that every email must include, the sending rules, and the campaign's email structure.",
      inputSchema: { campaign: campaignEnum },
      annotations: { readOnlyHint: true },
    },
    ({ campaign }) => safe(() => writingBrief(campaign)),
  );

  server.registerTool(
    "find_leads",
    {
      title: "Find leads",
      description:
        "Search for people from a plain-language prompt, e.g. 'founders of small AI startups in Bengaluru'. Saves new people as leads (duplicates are skipped). Costs Firecrawl credits: about 5 per person found.",
      inputSchema: {
        campaign: campaignEnum,
        prompt: z.string().min(5).describe("Who to find, in plain words."),
        limit: z.number().int().min(1).max(25).default(10),
      },
    },
    ({ campaign, prompt, limit }) =>
      safe(async () => {
        const people = await searchPeople(prompt, limit);
        const saved = await saveLeads(campaign, people);
        return { found: people.length, new_leads: saved.length, leads: saved.map(short) };
      }),
  );

  server.registerTool(
    "find_emails",
    {
      title: "Find work emails",
      description:
        "Find a verified work email for each lead (cheapest provider first). Leads with no email get status no_email. Costs about 10–30 Firecrawl credits per email found; misses are free.",
      inputSchema: { lead_ids: z.array(z.string().uuid()).min(1).max(25) },
    },
    ({ lead_ids }) =>
      safe(async () => {
        const out = [];
        for (const id of lead_ids) {
          try {
            out.push(short(await findEmail(id)));
          } catch (e) {
            out.push({ id, error: String(e) });
          }
        }
        return out;
      }),
  );

  server.registerTool(
    "research_company",
    {
      title: "Research company",
      description:
        "Read the lead's company website and save a short summary. Use one true, specific fact from it in the email. If the site is down, the lead is skipped. About 1 Firecrawl credit.",
      inputSchema: { lead_id: z.string().uuid() },
    },
    ({ lead_id }) => safe(async () => short(await researchCompany(lead_id))),
  );

  server.registerTool(
    "save_draft",
    {
      title: "Save email draft",
      description:
        "Save the email you wrote for a lead. It goes to the dashboard, where Mayank reviews it. When he approves it, the app sends it. Plain text only, 80–130 words, must include the core pitch from the brief.",
      inputSchema: {
        lead_id: z.string().uuid(),
        subject: z.string().min(3).max(120),
        body: z.string().min(50).max(3000),
      },
    },
    ({ lead_id, subject, body }) =>
      safe(async () => {
        const lead = await getLead(lead_id);
        if (!lead.email) throw new Error("This lead has no email yet. Run find_emails first.");
        if (["approved", "sending", "sent", "replied", "do_not_contact"].includes(lead.status)) {
          throw new Error(`Lead status is ${lead.status}. It cannot get a new draft.`);
        }
        await updateLead(lead_id, { subject, body, status: "drafted", error: null });
        const words = body.trim().split(/\s+/).length;
        return {
          saved: true,
          words,
          warning: words > 160 ? "This email is long. The rules ask for 80–130 words." : undefined,
          review_at: opts.dashboardUrl,
        };
      }),
  );

  server.registerTool(
    "list_leads",
    {
      title: "List leads",
      description:
        "List leads by campaign and status. Also returns today's send count, the daily cap, and how many approved emails wait in the send queue.",
      inputSchema: {
        campaign: campaignEnum.optional(),
        status: statusEnum.optional(),
        limit: z.number().int().min(1).max(100).default(30),
      },
      annotations: { readOnlyHint: true },
    },
    ({ campaign, status, limit }) =>
      safe(async () => {
        let q = db().from("leads").select("*").order("created_at", { ascending: false }).limit(limit);
        if (campaign) q = q.eq("campaign_id", await campaignId(campaign));
        if (status) q = q.eq("status", status);
        const { data, error } = await q;
        if (error) throw new Error(error.message);
        const queue = await queueStatus();
        return {
          sent_today: await sentToday(),
          daily_cap: dailyCap(),
          queue_waiting: queue.waiting,
          dashboard: opts.dashboardUrl,
          leads: (data as Lead[]).map(short),
        };
      }),
  );
}
