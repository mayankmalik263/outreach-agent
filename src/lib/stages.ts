// One stage for each lead, for the sheet, the deal board and the filters. Safe to use in the browser.
// The status column belongs to the send queue. The deal_stage column holds what happens after a reply.
export const STAGES = ["Found", "Drafted", "Approved", "Contacted", "Replied", "Call", "Proposal", "Won", "Lost", "Failed", "Skipped", "Do not contact"] as const;
export type Stage = (typeof STAGES)[number];
export const DEALS: Stage[] = ["Contacted", "Replied", "Call", "Proposal", "Won", "Lost"];
export const DEAL_VALUE: Partial<Record<Stage, "call" | "proposal" | "won" | "lost">> = { Call: "call", Proposal: "proposal", Won: "won", Lost: "lost" };

// Gmail gave no clear answer, so the email can be in the person's inbox. Only Mayank can see that, in the Sent folder.
export const MAYBE_SENT = "Maybe sent. The app got no answer from Gmail. Look in the Sent folder of Gmail before you send it again.";
export const maybeSent = (l: { error?: string | null }) => Boolean(l.error?.includes("Maybe sent."));

type L = { error?: string | null; status: string; deal_stage?: string | null; sent_at?: string | null; subject?: string | null; body?: string | null };

export function stageOf(l: L): Stage {
  if (l.status === "do_not_contact") return "Do not contact";
  const deal = STAGES.find((s) => DEAL_VALUE[s] && DEAL_VALUE[s] === l.deal_stage);
  if (deal && ["sent", "replied"].includes(l.status)) return deal;
  return ({ drafted: "Drafted", approved: "Approved", sending: "Approved", sent: "Contacted", replied: "Replied", skipped: "Skipped", failed: "Failed" } as Record<string, Stage>)[l.status] ?? "Found";
}

// Where you can move a lead by hand. "Approved" is never here: approving has its own button and checks.
export function movesFor(l: L): Stage[] {
  if (l.status === "sending" || l.status === "do_not_contact") return [];
  const here = stageOf(l);
  const out: Stage[] = [];
  if (["sent", "replied"].includes(l.status)) out.push(...DEALS.filter((s) => s !== "Contacted" || l.sent_at));
  else {
    // You can meet someone without an email. "Lost" needs a conversation first, so use "Skipped" here.
    out.push("Replied", "Call", "Proposal", "Won");
    if (maybeSent(l)) out.push("Contacted");
    else if (!l.sent_at) out.push("Skipped");
    if (["approved", "skipped", "failed"].includes(l.status) && !l.sent_at) out.push(l.subject && l.body ? "Drafted" : "Found");
  }
  out.push("Do not contact");
  return out.filter((s) => s !== here);
}
