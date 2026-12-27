// Everything Mayank can do on the desk. One function for each action, all with undo where it is possible.
// Approving is only possible here. Claude's tools (mcp-tools.ts) never call this file.
import { z } from "zod";
import { note, track, undoActivity } from "./activity";
import { campaignName, db, getLead, needsDesk, updateLead, type Followup, type Lead } from "./db";
import { blockedBy, gateText, loadBlocklist, sameAddress, validEmail, type Blocklist } from "./gate";
import { normalizeDomain } from "./leads";
import { buildPlan, dayStart, planDays } from "./plan";
import { rejectChosenProblem } from "./problems";
import { removeLeads, restoreLeads } from "./removed";
import { queueStatus, sendNow, sentToday } from "./sender";
import { DEAL_VALUE, maybeSent, movesFor, STAGES, stageOf, type Stage } from "./stages";
import { isSales } from "./style";
import { fillTemplate } from "./template";
import { record } from "./tracker";
import { appTimeZone } from "./window";

const id = z.string().uuid();
const ids = z.array(id).min(1).max(500);
const seen = z.string().min(10); // updated_at of the text that was on the screen
const line = (max: number) => z.string().trim().max(max);

export const DeskAction = z.discriminatedUnion("do", [
  z.object({ do: z.literal("edit"), id, field: z.enum(["company", "full_name", "location", "email", "tags", "my_notes"]), value: z.string().max(4000) }),
  z.object({ do: z.literal("stage"), id, to: z.enum(STAGES) }),
  z.object({ do: z.literal("approve"), items: z.array(z.object({ id, seen })).min(1).max(200) }),
  z.object({ do: z.literal("send_now"), items: z.array(z.object({ kind: z.enum(["lead", "followup"]), id, seen })).min(1).max(200) }),
  z.object({ do: z.literal("save_email"), id, seen, subject: line(120).min(3), body: z.string().trim().min(20).max(3000) }),
  z.object({ do: z.literal("skip"), ids }),
  z.object({ do: z.literal("remove"), ids }),
  z.object({ do: z.literal("tag"), ids, tag: line(40).min(1) }),
  z.object({ do: z.literal("campaign"), ids, campaign_id: id }),
  z.object({ do: z.literal("wrong_problem"), id }),
  z.object({ do: z.literal("move"), id, day: z.string().regex(/^\d{4}-\d\d-\d\d$/) }),
  z.object({
    do: z.literal("import"),
    campaign_id: id,
    rows: z.array(z.object({ company: line(200), name: line(200), title: line(200), place: line(200), email: line(200), website: line(300), tags: line(400), notes: line(2000) })).min(1).max(500),
  }),
  z.object({ do: z.literal("followup"), id, seen, to: z.enum(["save", "approved", "drafted", "cancelled"]), body: z.string().trim().min(20).max(1500).optional() }),
  z.object({ do: z.literal("view_save"), name: line(60).min(1), filter: z.object({ q: line(200), stage: line(40), campaign: line(60), tag: line(40) }) }),
  z.object({ do: z.literal("view_delete"), id }),
  z.object({ do: z.literal("template_save"), id: id.optional(), name: line(80).min(1), subject: line(200), body: z.string().max(3000) }),
  z.object({ do: z.literal("template_delete"), id }),
  z.object({ do: z.literal("template_use"), id, ids }),
  z.object({ do: z.literal("step"), step: z.number().int().min(1).max(3), days: z.number().int().min(1).max(60), enabled: z.boolean() }),
  z.object({ do: z.literal("undo"), id }),
  z.object({ do: z.literal("restore") }),
]);
export type DeskAction = z.infer<typeof DeskAction>;
export type DeskResult = { message: string; activityId?: string | null; id?: string; approved?: boolean };

const now = () => new Date().toISOString();
const nameOf = (l: Lead) => l.company || l.full_name || l.email || "a lead";
const s = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const must = (error: { message: string } | null) => {
  if (error) throw new Error(`${error.message}${needsDesk(error.message)}`);
};

// Changes a lead only when nobody changed it since we read it. So the queue and Claude cannot be overwritten.
async function patchLead(lead: Lead, patch: Partial<Lead>): Promise<boolean> {
  const { data, error } = await db().from("leads").update({ ...patch, updated_at: now() }).eq("id", lead.id).eq("updated_at", lead.updated_at).select("id");
  must(error);
  if (!data?.length) return false;
  record({ table: "leads", id: lead.id, before: lead, after: patch });
  return true;
}
const CHANGED = "Something changed this lead a moment ago. Look at the new version, then try again.";

async function loadLeads(list: string[]): Promise<Lead[]> {
  const out: Lead[] = [];
  for (let i = 0; i < list.length; i += 100) {
    const { data, error } = await db().from("leads").select("*").in("id", list.slice(i, i + 100));
    must(error);
    out.push(...(data as Lead[]));
  }
  return out;
}

async function each<T>(items: T[], run: (item: T) => Promise<boolean>): Promise<number> {
  let n = 0;
  for (let i = 0; i < items.length; i += 10) n += (await Promise.all(items.slice(i, i + 10).map(run))).filter(Boolean).length;
  return n;
}

async function stopFollowups(leadId: string) {
  const { data } = await db().from("followups").select("id, status").eq("lead_id", leadId).in("status", ["drafted", "approved"]);
  for (const f of data ?? []) {
    const { data: hit } = await db().from("followups").update({ status: "cancelled", updated_at: now() }).eq("id", f.id).eq("status", f.status).select("id");
    if (hit?.length) record({ table: "followups", id: f.id, before: { status: f.status }, after: { status: "cancelled" } });
  }
}

// Approved emails wait outside office hours. Say so at once, so nobody waits for an email that does not leave.
async function whenItGoes(): Promise<string> {
  const q = await queueStatus();
  if (!q.outsideWindow || !q.windowOpensAt) return "";
  const at = new Date(q.windowOpensAt).toLocaleString("en-GB", { timeZone: appTimeZone(), weekday: "long", hour: "2-digit", minute: "2-digit" });
  return ` Waits for office hours (${at}), or click Send now.`;
}

// The errors that stop an approval. The queue runs the same checks again when it sends.
export async function approvalErrors(lead: Lead, list?: Blocklist): Promise<string[]> {
  const blocked = blockedBy(list ?? (await loadBlocklist()), lead.email, lead.domain);
  if (blocked) return [`${blocked} is on the do-not-contact list.`];
  const twin = await sameAddress(lead, true);
  return [...(twin ? [twin] : []), ...gateText({ sales: isSales(await campaignName(lead.campaign_id)), to: lead.email, subject: lead.subject, body: lead.body })];
}

async function editCell(lead: Lead, field: string, raw: string): Promise<Partial<Lead>> {
  const value = raw.trim();
  if (field === "tags") return { tags: [...new Set(value.split(",").map((t) => t.trim().slice(0, 40)).filter(Boolean))].slice(0, 20) };
  if (field === "my_notes") return { my_notes: value || null };
  if (field === "company") return { company: value || null };
  if (field === "location") return { location: value || null };
  if (field === "full_name") {
    const [first, ...rest] = value.split(/\s+/);
    return { full_name: value, first_name: first || null, last_name: rest.join(" ") || null };
  }
  // The email address.
  const email = value.toLowerCase();
  if (lead.status === "approved") throw new Error("This email is approved. Cancel the send first, then change the address.");
  if (lead.sent_at || maybeSent(lead) || ["sending", "sent", "replied"].includes(lead.status)) throw new Error("The email already went to the old address, so the app keeps it.");
  if (!email) {
    if (lead.status === "drafted") throw new Error("A draft needs an email address.");
    return { email: null, email_source: null, ...(lead.status === "ready" ? { status: "new" } : {}) };
  }
  if (!validEmail(email)) throw new Error(`"${value}" is not a valid email address.`);
  const blocked = blockedBy(await loadBlocklist(), email, lead.domain);
  if (blocked) throw new Error(`${blocked} is on the do-not-contact list.`);
  const { data: twin } = await db().from("leads").select("id, company, full_name").eq("email", email).neq("id", lead.id).limit(1);
  if (twin?.length) throw new Error(`${twin[0].company || twin[0].full_name} already has this address.`);
  return { email, email_source: "you", ...(["new", "no_email"].includes(lead.status) ? { status: "ready" } : {}) };
}

async function moveStage(lead: Lead, to: Stage) {
  if (!movesFor(lead).includes(to)) {
    throw new Error(to === "Approved" ? "Open the draft in Review to approve it." : `${nameOf(lead)} cannot move from ${stageOf(lead)} to ${to}.`);
  }
  const deal = DEAL_VALUE[to] ?? null;
  // Migration 005 adds deal_stage. Without it, only the older moves work.
  const clear = lead.deal_stage ? { deal_stage: null } : {};
  let patch: Partial<Lead>;
  if (to === "Do not contact") patch = { status: "do_not_contact", error: /^Bounced/.test(lead.error ?? "") ? lead.error : null, ...clear }; // The bounce stop counts it.
  else if (to === "Skipped") patch = { status: "skipped", error: null };
  else if (to === "Drafted") patch = { status: "drafted", error: null };
  else if (to === "Found") patch = { status: lead.email ? "ready" : "new", error: null };
  else if (to === "Contacted") patch = { status: "sent", sent_at: lead.sent_at ?? lead.updated_at, error: null, ...clear }; // replied_at stays: checkReplies() then knows which message you rejected.
  else if (to === "Lost") patch = { deal_stage: "lost" };
  else patch = { status: "replied", replied_at: lead.replied_at ?? now(), error: null, ...(deal ? { deal_stage: deal } : clear) };
  if (!(await patchLead(lead, patch))) throw new Error(CHANGED);
  if (to !== "Contacted") await stopFollowups(lead.id);
}

export async function runDesk(a: DeskAction): Promise<DeskResult> {
  switch (a.do) {
    case "edit": {
      const lead = await getLead(a.id);
      const patch = await editCell(lead, a.field, a.value);
      const label = { company: "company name", full_name: "person", location: "place", email: "email address", tags: "tags", my_notes: "note" }[a.field];
      const { activityId } = await track("you", () => `Changed the ${label} of ${nameOf(lead)}`, () => updateLead(lead, patch));
      return { message: "Saved", activityId };
    }
    case "stage": {
      const lead = await getLead(a.id);
      const { activityId } = await track("you", () => `Moved ${nameOf(lead)} from ${stageOf(lead)} to ${a.to}`, () => moveStage(lead, a.to));
      return { message: `${nameOf(lead)} is now in ${a.to}.`, activityId };
    }
    case "approve": {
      const list = await loadBlocklist();
      const leads = new Map((await loadLeads(a.items.map((i) => i.id))).map((l) => [l.id, l]));
      const problems: string[] = [];
      let first = "";
      const { result, activityId } = await track(
        "you",
        (_r, n) => (n === 1 ? `Approved the email to ${first}` : `Approved ${n} emails`),
        async () => {
          let done = 0;
          // One at a time, so the send order is the order on the screen.
          for (const item of a.items) {
            const lead = leads.get(item.id);
            if (!lead) continue;
            const ready = ["drafted", "failed"].includes(lead.status) && !lead.sent_at && !maybeSent(lead);
            const errors = maybeSent(lead) ? [lead.error!] : !ready ? [`It is in ${stageOf(lead)}, not a draft.`] : Date.parse(lead.updated_at) !== Date.parse(item.seen) ? ["It changed since you looked at it. Read it again."] : await approvalErrors(lead, list);
            if (!errors.length && !(await patchLead(lead, { status: "approved", approved_at: now(), error: null, ...(lead.send_after ? { send_after: null } : {}) } as Partial<Lead>))) errors.push(CHANGED);
            if (errors.length) problems.push(`${nameOf(lead)}: ${errors.join(" ")}`);
            else {
              done++;
              first ||= nameOf(lead);
            }
          }
          return done;
        },
      );
      if (!result) throw new Error(`Not approved. ${problems.join(" ") || "Select a draft first."}`);
      return { message: `${s(result, "email")} approved.${await whenItGoes()}${problems.length ? ` Not approved: ${problems.join(" ")}` : ""}`, activityId, approved: true };
    }
    case "send_now": {
      const r = await sendNow(a.items);
      const bad = r.problems.join(" ");
      if (!r.sent.length) throw new Error(`Nothing was sent. ${bad}`);
      return { message: `${r.sent.length === 1 ? `Sent to ${r.sent[0]}.` : `${r.sent.length} emails sent.`}${bad ? ` Not sent: ${bad}` : ""}` };
    }
    case "save_email": {
      const lead = await getLead(a.id);
      if (!["drafted", "failed", "ready"].includes(lead.status) || lead.sent_at || maybeSent(lead)) throw new Error("Only a draft can change. If it is approved, cancel the send first.");
      if (Date.parse(lead.updated_at) !== Date.parse(a.seen)) throw new Error("Claude or the app changed this email while you typed. Copy your text, press Cancel, and look at the new version.");
      const { activityId } = await track("you", () => `Edited the email to ${nameOf(lead)}`, async () => {
        if (!(await patchLead(lead, { subject: a.subject, body: a.body, status: "drafted", error: null }))) throw new Error(CHANGED);
      });
      return { message: "Saved", activityId };
    }
    case "skip": {
      const leads = (await loadLeads(a.ids)).filter((l) => l.status !== "skipped" && movesFor(l).includes("Skipped"));
      if (!leads.length) throw new Error("A sent email cannot be skipped. Nothing changed.");
      const { result, activityId } = await track("you", (_r, n) => (n === 1 ? `Skipped ${nameOf(leads[0])}` : `Skipped ${n} leads`), () => each(leads, (l) => patchLead(l, { status: "skipped", error: null })));
      return { message: `${s(result, "lead")} skipped.`, activityId };
    }
    case "remove": {
      const { result, activityId } = await track("you", (r) => `Removed ${s(r?.removed ?? 0, "lead")}`, () => removeLeads({ leadIds: a.ids }));
      const kept = a.ids.length - result.removed;
      return { message: `${s(result.removed, "lead")} removed.${kept ? ` ${kept} stay, because an email was sent.` : ""}`, activityId };
    }
    case "tag": {
      const leads = (await loadLeads(a.ids)).filter((l) => !(l.tags ?? []).includes(a.tag));
      const { result, activityId } = await track("you", (_r, n) => `Tagged ${s(n, "lead")} “${a.tag}”`, () => each(leads, (l) => patchLead(l, { tags: [...(l.tags ?? []), a.tag] })));
      return { message: `Tag added to ${s(result, "lead")}.`, activityId };
    }
    case "campaign": {
      const name = await campaignName(a.campaign_id);
      const leads = (await loadLeads(a.ids)).filter((l) => l.campaign_id !== a.campaign_id && !l.sent_at && !["approved", "sending", "replied", "do_not_contact"].includes(l.status));
      if (!leads.length) throw new Error("Only leads with no approved or sent email can move to another campaign.");
      const { result, activityId } = await track("you", (_r, n) => `Moved ${s(n, "lead")} to ${name}`, () => each(leads, (l) => patchLead(l, { campaign_id: a.campaign_id })));
      return { message: `${s(result, "lead")} moved to ${name}.`, activityId };
    }
    case "wrong_problem": {
      const lead = await getLead(a.id);
      if (!["drafted", "ready"].includes(lead.status)) throw new Error("Only a draft that is not sent can go back to Claude.");
      await rejectChosenProblem(a.id);
      await note("you", `Marked the problem of ${nameOf(lead)} as wrong`);
      return { message: "Sent back to Claude. Ask the chat to write it again." };
    }
    case "move": {
      const lead = await getLead(a.id);
      if (lead.status !== "approved") throw new Error("Only an approved email is in the calendar.");
      const today = planDays()[0];
      const { activityId } = await track("you", () => `Moved the email to ${nameOf(lead)} to ${a.day}`, async () => {
        if (!(await patchLead(lead, { send_after: a.day <= today ? null : dayStart(a.day) }))) throw new Error(CHANGED);
      });
      const [{ data }, { data: fus }] = await Promise.all([db().from("leads").select("*").eq("status", "approved"), db().from("followups").select("*").eq("status", "approved")]);
      const got = buildPlan(data as Lead[], (fus ?? []) as Followup[], await sentToday()).find((p) => p.id === a.id)?.day;
      const say = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });
      return { message: got && got !== a.day ? `${say(a.day)} is not possible (the day is full or the office is closed). It goes on ${say(got)}.` : `Moved to ${say(a.day)}.`, activityId };
    }
    case "import":
      return importRows(a.campaign_id, a.rows);
    case "followup":
      return changeFollowup(a);
    case "view_save": {
      must((await db().from("saved_views").insert({ name: a.name, filter: a.filter })).error);
      return { message: "View saved" };
    }
    case "view_delete": {
      must((await db().from("saved_views").delete().eq("id", a.id)).error);
      return { message: "View deleted" };
    }
    case "template_save": {
      const row = { name: a.name, subject: a.subject, body: a.body, updated_at: now() };
      const { data, error } = a.id ? await db().from("templates").update(row).eq("id", a.id).select("id").single() : await db().from("templates").insert(row).select("id").single();
      must(error);
      return { message: "Template saved", id: data!.id as string };
    }
    case "template_delete": {
      must((await db().from("templates").delete().eq("id", a.id)).error);
      return { message: "Template deleted" };
    }
    case "template_use":
      return applyTemplate(a.id, a.ids);
    case "step": {
      must((await db().from("sequence_steps").update({ days: a.days, enabled: a.enabled }).eq("step", a.step)).error);
      return { message: "Sequence saved" };
    }
    case "undo": {
      const r = await undoActivity(a.id);
      if (!r.undone) throw new Error("This cannot be undone now. The lead changed again, or the email is already sent.");
      return { message: `Undone.${r.drafts ? " The email is a draft again, because its text or address changed. Approve it again to send it." : ""}${r.kept ? ` ${s(r.kept, "lead")} stay as they are, because they changed again.` : ""}` };
    }
    case "restore": {
      const r = await restoreLeads();
      return { message: `${s(r.restored, "lead")} put back. Emails that were approved are drafts again.` };
    }
  }
}

async function changeFollowup(a: Extract<DeskAction, { do: "followup" }>): Promise<DeskResult> {
  const { data, error } = await db().from("followups").select("*").eq("id", a.id).single();
  must(error);
  const f = data as Followup;
  const lead = await getLead(f.lead_id);
  if (["sent", "sending", "cancelled"].includes(f.status)) throw new Error(`This follow-up is already ${f.status}.`);
  if (Date.parse(f.updated_at) !== Date.parse(a.seen)) throw new Error(a.body ? "Claude or the app changed this follow-up while you typed. Copy your text, press Discard my text, and look at the new version." : "This follow-up changed since you looked at it. Read it again.");
  if (a.body && f.status === "approved") throw new Error("Cancel the send first, then change the text.");
  if (maybeSent(f) && !["drafted", "cancelled"].includes(a.to)) throw new Error(f.error!);
  const body = a.body ?? f.body;
  if (a.to === "approved") {
    if (lead.status !== "sent") throw new Error(`The lead is in ${stageOf(lead)}. Follow-ups go only to people who did not reply.`);
    const errors = await approvalErrors(lead).then(async (e) => (e[0]?.includes("do-not-contact") ? e : gateText({ sales: isSales(await campaignName(lead.campaign_id)), to: lead.email, subject: lead.subject, body, followup: true })));
    if (errors.length) throw new Error(`Not approved. ${errors.join(" ")}`);
  }
  const status = a.to === "save" ? "drafted" : a.to;
  const verb = { save: "Edited", approved: "Approved", drafted: f.status === "failed" ? "Made a draft again of" : "Cancelled the send of", cancelled: "Dropped" }[a.to];
  const { activityId } = await track("you", () => `${verb} the follow-up to ${nameOf(lead)}`, async () => {
    const { data: hit, error: e } = await db()
      .from("followups")
      .update({ body, status, error: null, updated_at: now(), ...(a.to === "approved" ? { approved_at: now() } : {}) })
      .eq("id", f.id)
      .eq("updated_at", f.updated_at)
      .select("id");
    must(e);
    if (!hit?.length) throw new Error("This follow-up changed a moment ago. Read it again.");
    record({ table: "followups", id: f.id, before: { status: f.status, body: f.body, error: f.error }, after: { status, body, error: null } });
  });
  return { message: { save: "Saved", approved: `Follow-up approved.${a.to === "approved" ? await whenItGoes() : ""}`, drafted: f.status === "failed" ? "It is a draft again." : "Send cancelled.", cancelled: "Follow-up dropped." }[a.to], activityId, approved: a.to === "approved" };
}

async function applyTemplate(templateId: string, leadIds: string[]): Promise<DeskResult> {
  const { data: t, error } = await db().from("templates").select("*").eq("id", templateId).single();
  must(error);
  const leads = (await loadLeads(leadIds)).filter((l) => ["drafted", "ready"].includes(l.status) && l.email && !l.sent_at);
  if (!leads.length) throw new Error("A template needs leads with an email address and no approved or sent email.");
  const cards = leads.map((l) => l.problem_id).filter(Boolean) as string[];
  const { data: problems } = cards.length ? await db().from("lead_problems").select("id, task, evidence").in("id", cards) : { data: [] };
  const byId = new Map((problems ?? []).map((p) => [p.id, p]));
  const skipped: string[] = [];
  const { result, activityId } = await track("you", (_r, n) => `Used “${t!.name}” for ${s(n, "email")}`, () =>
    each(leads, async (l) => {
      const p = l.problem_id ? byId.get(l.problem_id) : null;
      const v = { first_name: l.first_name || (l.full_name ?? "").split(" ")[0], company: l.company ?? "", task: p?.task ?? "", quote: p?.evidence?.[0]?.quote ?? "" };
      const [subject, body] = [fillTemplate(t!.subject, v), fillTemplate(t!.body, v)];
      const missing = [...new Set([...subject.missing, ...body.missing])];
      if (missing.length || !subject.text.trim() || !body.text.trim()) {
        skipped.push(`${nameOf(l)} (${missing.length ? `no ${missing.join(", ").replace("_", " ")}` : "the template is empty"})`);
        return false;
      }
      return patchLead(l, { subject: subject.text, body: body.text, status: "drafted", error: null });
    }),
  );
  if (!result) throw new Error(`No email changed. ${skipped.join(", ")}`);
  return { message: `${s(result, "draft")} written from the template.${skipped.length ? ` Not changed: ${skipped.join(", ")}.` : ""}`, activityId };
}

const FREE = /@(gmail|googlemail|yahoo|hotmail|outlook|live|icloud|proton|protonmail|rediffmail|aol)\./i;

async function importRows(campaign: string, rows: Extract<DeskAction, { do: "import" }>["rows"]): Promise<DeskResult> {
  await campaignName(campaign);
  const list = await loadBlocklist();
  const { data: old, error } = await db().from("leads").select("email, full_name, company").limit(5000);
  must(error);
  const key = (name: string | null, company: string | null) => `${name ?? ""}|${company ?? ""}`.toLowerCase();
  const known = new Set((old ?? []).flatMap((l) => [l.email?.toLowerCase(), key(l.full_name, l.company)]).filter(Boolean));
  const left: Record<string, number> = {};
  const skip = (why: string) => void (left[why] = (left[why] ?? 0) + 1);
  const fresh = rows.flatMap((r) => {
    const email = r.email.toLowerCase();
    if (!r.company && !r.name && !email) return [];
    if (email && !validEmail(email)) return (skip("bad email address"), []);
    const domain = normalizeDomain(r.website) ?? (email && !FREE.test(email) ? email.split("@")[1] : null);
    if (blockedBy(list, email || null, domain)) return (skip("on the do-not-contact list"), []);
    const k = key(r.name, r.company);
    if ((email && known.has(email)) || known.has(k)) return (skip("already in the sheet"), []);
    known.add(k);
    if (email) known.add(email);
    const [first, ...rest] = r.name.split(/\s+/);
    return [{
      campaign_id: campaign, full_name: r.name, first_name: first || null, last_name: rest.join(" ") || null, title: r.title || null, company: r.company || null, domain, location: r.place || null,
      email: email || null, email_source: email ? "import" : null, source: "import", status: email ? "ready" : "new", my_notes: r.notes || null,
      tags: [...new Set(r.tags.split(/[;,]/).map((t) => t.trim().slice(0, 40)).filter(Boolean))],
    }];
  });
  const why = Object.entries(left).map(([k, n]) => `${n} ${k}`).join(", ");
  if (!fresh.length) throw new Error(`No new leads in this file.${why ? ` ${why}.` : ""}`);
  const { result, activityId } = await track("you", (r) => `Imported ${s(r ?? 0, "lead")}`, async () => {
    const { data, error: e } = await db().from("leads").insert(fresh).select("id, status");
    must(e);
    for (const l of data!) record({ table: "leads", id: l.id, before: null, after: { status: l.status } });
    return data!.length;
  });
  return { message: `${s(result, "lead")} imported.${why ? ` Left out: ${why}.` : ""}`, activityId };
}
