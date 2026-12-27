// What /api/state and /api/leads/[id] return, and what every screen of the desk gets.
import type { Activity } from "@/lib/activity";
import type { Followup, Lead, Problem } from "@/lib/db";
import type { DeskAction } from "@/lib/desk";
import type { Step } from "@/lib/followups";
import type { PlanItem } from "@/lib/plan";
import type { replyStats } from "@/lib/stats";

export type { DeskAction, Followup, Lead, PlanItem, Step };
export type LogRow = Omit<Activity, "changes">;
export type Card = Pick<Problem, "id" | "task" | "confidence" | "category" | "evidence">;
export type Filter = { q: string; stage: string; campaign: string; tag: string };
export type SavedView = { id: string; name: string; filter: Filter };
export type Template = { id: string; name: string; subject: string; body: string };

export type DeskState = {
  v: string;
  deskReady: boolean;
  leads: Lead[];
  removedCount: number;
  campaigns: { id: string; name: string }[];
  problems: Card[];
  followups: Followup[];
  stats: Awaited<ReturnType<typeof replyStats>> | null;
  activity: LogRow[];
  views: SavedView[];
  templates: Template[];
  steps: Step[];
  due: { id: string; days: number; number: number }[];
  plan: PlanItem[];
  planDays: string[];
  gmail: string | null;
  gmailExpired: boolean;
  gmailCanRead: boolean;
  sentToday: number;
  dailyCap: number;
  ownerName: string | null;
  queue: { waiting: number; outsideWindow: number; windowOpensAt: string | null; paused: string | null };
};

export type Detail = {
  lead: Lead;
  problems: Problem[];
  sources: { ref: string; kind: string; url: string | null; title: string | null }[];
  followups: Followup[];
  samples: { slug: string; title: string; views: number; last_viewed_at: string | null }[];
  activity: LogRow[];
  checks: string[];
};

export type DeskProps = {
  state: DeskState;
  // Saves one action, shows the answer with an Undo button, and loads the new data. False when it failed.
  act: (action: DeskAction) => Promise<boolean>;
  open: (id: string | null) => void;
  say: (text: string, ids?: string[]) => void; // sends a chat message
  ask: (text: string, ids?: string[]) => void; // only fills the chat box
  sending: boolean; // "Send now" is at work
};

// What "Send now" sends. `seen` is the version on the screen, so a text that changed is not sent unread.
export type SendItem = { kind: "lead" | "followup"; id: string; seen: string };
export const leadItem = (l: Lead): SendItem => ({ kind: "lead", id: l.id, seen: l.updated_at });
export const followupItem = (f: Followup): SendItem => ({ kind: "followup", id: f.id, seen: f.updated_at });
// All approved emails, in the order of the calendar.
export const waitingItems = (state: DeskState): SendItem[] =>
  state.plan.flatMap((p) => {
    const row = p.kind === "lead" ? state.leads.find((l) => l.id === p.id) : state.followups.find((f) => f.id === p.id);
    return row ? [{ kind: p.kind, id: p.id, seen: row.updated_at }] : [];
  });

export const nameOf = (l: Lead) => l.company || l.full_name || l.email || "Unknown";
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
