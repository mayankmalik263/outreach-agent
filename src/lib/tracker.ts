// Collects the database changes of one action, so the action can be undone. See activity.ts.
import { AsyncLocalStorage } from "node:async_hooks";

export type Row = Record<string, unknown>;
export type Change = { table: "leads" | "followups"; id: string; before: Row | null; after: Row };

export const tracker = new AsyncLocalStorage<Change[]>();
export const tracking = () => tracker.getStore() !== undefined;
export function record(change: Change): void {
  tracker.getStore()?.push(change);
}
