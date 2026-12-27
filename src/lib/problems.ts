// Problem cards: the repeatable manual task that each email is about.
// The server checks every quote against the saved source text, so Claude cannot invent evidence.
import { z } from "zod";
import { db, getLead, isLocked, updateLead, type Evidence, type LeadSource, type Problem } from "./db";
import { loadSources } from "./scan";

export const ProblemInput = z.object({
  task: z.string().min(10).max(300).describe("The repeated manual task, in one sentence."),
  trigger: z.string().max(200).optional().describe("What starts the task each time, e.g. 'each new WhatsApp order'."),
  evidence: z
    .array(
      z.object({
        source_id: z.string().regex(/^S\d+$/).describe("Source ID from the evidence pack, e.g. S3."),
        quote: z.string().min(12).max(400).describe("Exact words copied from that source."),
      }),
    )
    .min(1)
    .max(4),
  confidence: z.enum(["high", "medium", "low"]),
  est_volume: z.string().max(160).optional().describe("How often it happens. An estimate."),
  est_time_cost: z.string().max(160).optional().describe("Time lost per week. An estimate."),
  fix: z.string().min(10).max(500).describe("What the small AI system does, in 2 sentences."),
  sample: z.string().max(300).optional().describe("A free thing Mayank can make from public data to show the fix."),
  category: z
    .string()
    .regex(/^[a-z][a-z-]{1,30}$/)
    .optional()
    .describe("Short tag: data-entry, follow-up, scheduling, faq, doc-formatting, screening, reporting, quoting, onboarding."),
});
export type ProblemInput = z.infer<typeof ProblemInput>;

// Lower case, straight quotes, no markdown marks, single spaces.
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/[*_`#>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function quoteFound(quote: string, source: LeadSource): boolean {
  const q = normalize(quote).replace(/^["'.\s]+|["'.\s]+$/g, "");
  if (q.split(" ").length < 3 || q.includes("...")) return false;
  return normalize(source.excerpt).includes(q);
}

const RANK = { high: 0, medium: 1, low: 2 } as const;

export async function saveProblems(
  leadId: string,
  problems: ProblemInput[],
  chosenIndex?: number,
): Promise<{ saved: Problem[]; chosen: Problem }> {
  const lead = await getLead(leadId);
  if (isLocked(lead)) throw new Error("An email to this lead is approved or already went out (or it is blocked), so its problem card stays.");
  const sources = await loadSources(leadId);
  if (!sources.length) throw new Error("This lead has no saved sources. Run scan_business first.");
  const byRef = new Map(sources.map((s) => [s.ref, s]));

  const failures: string[] = [];
  problems.forEach((p, i) => {
    for (const e of p.evidence) {
      const src = byRef.get(e.source_id);
      if (!src) failures.push(`card ${i + 1}: source ${e.source_id} does not exist`);
      else if (!quoteFound(e.quote, src)) failures.push(`card ${i + 1}: the quote "${e.quote.slice(0, 80)}" is not in ${e.source_id}`);
    }
  });
  if (failures.length) {
    throw new Error(
      `Evidence check failed. Copy quotes word for word from the evidence pack (no "...", at least 3 words). ${failures.join("; ")}`,
    );
  }

  const pick =
    chosenIndex !== undefined && chosenIndex >= 0 && chosenIndex < problems.length
      ? chosenIndex
      : problems.map((p, i) => ({ i, r: RANK[p.confidence] })).sort((a, b) => a.r - b.r || a.i - b.i)[0].i;

  // A new set of cards replaces the old ones. Cards Mayank rejected stay, so they are not picked again.
  // The old cards go last, so an error never leaves the lead without a card.
  const old = (await listProblems(leadId)).filter((p) => !p.rejected).map((p) => p.id);
  const { data, error } = await db()
    .from("lead_problems")
    .insert(
      problems.map((p, i) => ({
        lead_id: leadId,
        task: p.task,
        trigger: p.trigger ?? null,
        evidence: p.evidence satisfies Evidence[],
        confidence: p.confidence,
        est_volume: p.est_volume ?? null,
        est_time_cost: p.est_time_cost ?? null,
        fix: p.fix,
        sample: p.sample ?? null,
        category: p.category ?? null,
        chosen: i === pick,
      })),
    )
    .select("*");
  if (error) throw new Error(`Could not save problems: ${error.message}`);
  const saved = data as Problem[];
  const chosen = saved.find((p) => p.chosen)!;
  try {
    await updateLead(lead, { problem_id: chosen.id, note: null });
  } catch (e) {
    await db().from("lead_problems").delete().in("id", saved.map((p) => p.id));
    throw e;
  }
  if (old.length) await db().from("lead_problems").delete().in("id", old);
  return { saved, chosen };
}

export async function getProblem(id: string | null): Promise<Problem | null> {
  if (!id) return null;
  const { data } = await db().from("lead_problems").select("*").eq("id", id).maybeSingle();
  return (data as Problem) ?? null;
}

export async function listProblems(leadId: string): Promise<Problem[]> {
  const { data, error } = await db().from("lead_problems").select("*").eq("lead_id", leadId).order("created_at");
  if (error) throw new Error(error.message);
  return data as Problem[];
}

// Dashboard "Wrong problem": reject the chosen card, switch to the next card, and send the lead back to Claude.
export async function rejectChosenProblem(leadId: string): Promise<Problem | null> {
  const lead = await getLead(leadId);
  const rest = (await listProblems(leadId)).filter((p) => !p.rejected && p.id !== lead.problem_id).sort((a, b) => RANK[a.confidence] - RANK[b.confidence]);
  const next = rest[0] ?? null;
  // The lead first: it stops here if the email left in the meantime.
  await updateLead(lead, {
    problem_id: next?.id ?? null,
    status: "ready",
    note: next
      ? "Mayank marked the problem as wrong. Rewrite the email about the next problem card."
      : "Mayank marked the problem as wrong. Find a new problem (scan_business, then save_problems), or skip the lead.",
  });
  if (lead.problem_id) await db().from("lead_problems").update({ rejected: true, chosen: false }).eq("id", lead.problem_id);
  if (next) await db().from("lead_problems").update({ chosen: true }).eq("id", next.id);
  return next;
}
