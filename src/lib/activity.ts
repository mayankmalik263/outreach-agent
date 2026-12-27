// The activity list: what Mayank and Claude changed, and undo.
// Undo never sends or approves an email: an email that was approved comes back as a draft.
import { db } from "./db";
import { MARK } from "./removed";
import { tracker, type Change, type Row } from "./tracker";

export type Activity = { id: string; who: "you" | "claude" | "app"; label: string; changes: Change[]; undoable: boolean; undone_at: string | null; created_at: string };

// Only these columns are put back. The rest (other dates, problem cards, sources) stay as they are.
const KEYS = [
  "status", "subject", "body", "email", "email_source", "error", "note", "tags", "my_notes", "deal_stage", "send_after",
  "sent_at", "replied_at", "campaign_id", "full_name", "first_name", "last_name", "company", "title", "location",
];
const GONE = ["sending", "sent", "replied"];
const same = (a: unknown, b: unknown) => {
  const v = (x: unknown) => (typeof x === "string" && /^\d{4}-\d\d-\d\dT/.test(x) ? new Date(x).toISOString() : JSON.stringify(x ?? null));
  return v(a) === v(b);
};

// One entry for each row: the first old value and the last new value of each column.
function merge(changes: Change[]): Change[] {
  const rows = new Map<string, Change>();
  for (const c of changes) {
    const key = `${c.table}:${c.id}`;
    const old = rows.get(key);
    if (!old) rows.set(key, { ...c, before: c.before && { ...c.before }, after: { ...c.after } });
    else {
      if (old.before) old.before = { ...c.before, ...old.before };
      Object.assign(old.after, c.after);
    }
  }
  return [...rows.values()].flatMap((c): Change[] => {
    if (!c.before) return [{ ...c, after: { status: c.after.status } }];
    const keys = KEYS.filter((k) => k in c.after && !same(c.before![k], c.after[k]));
    if (!keys.length) return [];
    const pick = (r: Row) => Object.fromEntries(keys.map((k) => [k, r[k] ?? null]));
    return [{ ...c, before: pick(c.before), after: pick(c.after) }];
  });
}

// A line with no undo, for example "Sent the email to ...". A missing table must not stop the queue.
export async function note(who: Activity["who"], label: string): Promise<void> {
  const { error } = await db().from("activity").insert({ who, label, changes: [], undoable: false });
  if (error) console.error("[activity]", error.message);
}

const LIST = "id, who, label, undoable, undone_at, created_at";
// Null: migration 005 has not run yet.
export async function listActivity(): Promise<Omit<Activity, "changes">[] | null> {
  const { data, error } = await db().from("activity").select(LIST).order("created_at", { ascending: false }).limit(80);
  return error ? null : (data as Omit<Activity, "changes">[]);
}

export async function leadActivity(leadId: string): Promise<Omit<Activity, "changes">[]> {
  const { data } = await db().from("activity").select(LIST).contains("changes", JSON.stringify([{ id: leadId }])).order("created_at", { ascending: false }).limit(50);
  return (data ?? []) as Omit<Activity, "changes">[];
}

// Runs an action and saves what it changed. The label gets the result and the number of changed rows.
export async function track<T>(who: Activity["who"], label: (result: T | undefined, rows: number) => string, run: () => Promise<T>): Promise<{ result: T; activityId: string | null }> {
  const changes: Change[] = [];
  let result: T | undefined;
  let activityId: string | null = null;
  try {
    result = await tracker.run(changes, run);
  } finally {
    // Also after an error: a part of the action can be done.
    const rows = merge(changes);
    if (rows.length) {
      const { data, error } = await db().from("activity").insert({ who, label: label(result, rows.length), changes: rows, undoable: true }).select("id").single();
      if (error) console.error("[activity]", error.message);
      else activityId = data.id as string;
    }
  }
  return { result: result as T, activityId };
}

export async function undoActivity(id: string): Promise<{ undone: number; kept: number; drafts: number }> {
  const now = new Date().toISOString();
  // Claim it first, so two clicks cannot undo it twice.
  const { data: hit, error } = await db().from("activity").update({ undone_at: now }).eq("id", id).is("undone_at", null).select("*");
  if (error) throw new Error(error.message);
  if (!hit?.length) throw new Error("This change is already undone.");
  let undone = 0;
  let drafts = 0; // approvals that this undo took back
  const changes = (hit[0] as Activity).changes;
  for (const c of [...changes].reverse()) {
    const { data: row } = await db().from(c.table).select("*").eq("id", c.id).maybeSingle();
    // Someone changed it later, or the email left: keep the newer state.
    if (!row || Object.keys(c.after).some((k) => !same(row[k], c.after[k]))) continue;
    if (GONE.includes(row.status) && ["subject", "body", "email"].some((k) => k in c.after)) continue;
    if (!c.before && c.table === "followups") {
      // "cancelled" would use up this step of the sequence. A draft that you edited stays.
      if (row.updated_at !== row.created_at) continue;
      const { data: gone } = await db().from("followups").delete().eq("id", c.id).eq("updated_at", row.updated_at).select("id");
      if (gone?.length) undone++;
      continue;
    }
    let patch: Row;
    // You approved the text and the address that you saw. With another text or address, it needs a new approval.
    const unapprove = row.status === "approved" && ["subject", "body", "email"].some((k) => k in c.after);
    if (c.before) patch = { ...c.before, ...(unapprove || c.before.status === "approved" || c.before.status === "sending" ? { status: "drafted" } : {}) };
    else patch = { status: "skipped", error: `${MARK}${row.status}.` };
    const { data: done, error: e } = await db().from(c.table).update({ ...patch, updated_at: now }).eq("id", c.id).eq("updated_at", row.updated_at).select("id");
    if (e || !done?.length) continue;
    undone++;
    if (unapprove) drafts++;
  }
  if (!undone) await db().from("activity").update({ undone_at: null }).eq("id", id);
  return { undone, kept: changes.length - undone, drafts };
}
