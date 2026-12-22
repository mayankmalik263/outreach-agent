// Checks that the database has everything that migrations 002 and 003 add.
// Run: npx tsx scripts/check-db.mts
import { config } from "dotenv";
import { db } from "../src/lib/db";

config({ path: ".env.local", quiet: true });
let ok = true;
for (const t of ["leads", "campaigns", "app_state", "lead_sources", "lead_problems", "followups", "samples"]) {
  const { error } = await db().from(t).select("*", { head: true, count: "exact" });
  if (error) ok = false;
  console.log(`${error ? "MISSING" : "ok     "} table ${t}${error ? `: ${error.message}` : ""}`);
}
for (const [fn, args] of [
  ["sent_count_today", { p_tz: "Asia/Kolkata" }],
  ["view_sample", { p_slug: "zzzz-none" }],
] as const) {
  const { error } = await db().rpc(fn, args);
  if (error) ok = false;
  console.log(`${error ? "MISSING" : "ok     "} function ${fn}${error ? `: ${error.message}` : ""}`);
}
const cols = await db().from("leads").select("problem_id, scanned_at, note, message_id_header, replied_at, reply_checked_at").limit(1);
if (cols.error) ok = false;
console.log(`${cols.error ? "MISSING" : "ok     "} new lead columns${cols.error ? `: ${cols.error.message}` : ""}`);
const { data: c } = await db().from("campaigns").select("name");
const hasCampaign = (c ?? []).some((x) => x.name === "ai-automation");
if (!hasCampaign) ok = false;
console.log(`${hasCampaign ? "ok     " : "MISSING"} campaign ai-automation`);
console.log(ok ? "\nDatabase is ready." : "\nRun supabase/migrations/003_problems.sql in the Supabase SQL editor.");
process.exitCode = ok ? 0 : 1;
