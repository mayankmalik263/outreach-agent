// The send calendar: an estimate of the day on which each approved email goes out.
// It follows the same rules as the queue: send window, daily cap, "not before" date, oldest approval first.
import type { Followup, Lead } from "./db";
import { dailyCap } from "./env";
import { startOfDay } from "./sender";
import { appTimeZone, nextOpen, recipientZone } from "./window";

export type PlanItem = { id: string; kind: "lead" | "followup"; lead_id: string; day: string; at: string };

const dayKey = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: appTimeZone(), year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const nextDay = (d: Date) => new Date(startOfDay(new Date(Date.parse(startOfDay(d)) + 26 * 3600_000)));

// The next 5 working days, from today, in the app's time zone.
export function planDays(now = new Date()): string[] {
  const days: string[] = [];
  for (let d = now; days.length < 5; d = nextDay(d)) if (![0, 6].includes(new Date(`${dayKey(d)}T12:00:00Z`).getUTCDay())) days.push(dayKey(d));
  return days;
}

// Midnight of a day like 2026-12-28 in the app's time zone.
export const dayStart = (day: string) => startOfDay(new Date(`${day}T12:00:00Z`));

export function buildPlan(leads: Lead[], followups: Followup[], sentToday: number, now = new Date()): PlanItem[] {
  const order = <T extends { approved_at?: string | null }>(x: T[]) => [...x].sort((a, b) => String(a.approved_at ?? "").localeCompare(String(b.approved_at ?? "")));
  const byId = new Map(leads.map((l) => [l.id, l]));
  const queue = [
    ...order(leads.filter((l) => l.status === "approved")).map((l) => ({ id: l.id, kind: "lead" as const, lead: l })),
    ...order(followups.filter((f) => f.status === "approved")).flatMap((f) => (byId.has(f.lead_id) ? [{ id: f.id, kind: "followup" as const, lead: byId.get(f.lead_id)! }] : [])),
  ];
  const used = new Map([[dayKey(now), sentToday]]);
  return queue.map(({ id, kind, lead }) => {
    const zone = recipientZone(lead.location, lead.domain);
    const after = kind === "lead" && lead.send_after ? new Date(lead.send_after) : now;
    let from = after > now ? after : now;
    let at = nextOpen(zone, from) ?? from;
    for (let i = 0; i < 120 && (used.get(dayKey(at)) ?? 0) >= dailyCap(at); i++) {
      from = nextDay(at);
      at = nextOpen(zone, from) ?? from;
    }
    const day = dayKey(at);
    used.set(day, (used.get(day) ?? 0) + 1);
    return { id, kind, lead_id: lead.id, day, at: at.toISOString() };
  });
}
