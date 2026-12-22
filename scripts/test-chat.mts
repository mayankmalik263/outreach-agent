// End-to-end test of the in-app chat API against a running local app.
// Turn 1 asks for leads; turn 2 asks a follow-up that needs turn 1 (checks that the session continues).
// It signs the owner session with SESSION_SECRET from .env.local. Run: npx tsx scripts/test-chat.mts [base-url]
import { config } from "dotenv";
import { createSession, SESSION_COOKIE } from "../src/lib/session";

config({ path: ".env.local", quiet: true });
const BASE = process.argv[2] ?? "http://localhost:3001";
const cookie = `${SESSION_COOKIE}=${createSession(process.env.OWNER_EMAIL!).value}`;

async function turn(message: string, threadId?: string) {
  const t = Date.now();
  const res = await fetch(`${BASE}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({ message, threadId }),
  });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let thread = threadId;
  let text = "";
  const tools: string[] = [];
  let done = false;
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      const e = JSON.parse(line);
      if (e.type === "thread") thread = e.thread.id;
      if (e.type === "text") text += e.text;
      if (e.type === "tool_start") tools.push(e.tool.name);
      if (e.type === "error") console.log("  ERROR", e.message);
      if (e.type === "done") done = true;
    }
  }
  console.log(`  ${((Date.now() - t) / 1000).toFixed(1)} s, tools: ${tools.join(", ") || "none"}, saved: ${done}`);
  console.log(`  answer: ${text.slice(0, 300).replace(/\n/g, " ")}`);
  return { thread: thread!, text, tools, done };
}

const results: boolean[] = [];
const check = (ok: boolean, label: string) => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
};

const unauth = await fetch(`${BASE}/api/chat`, { method: "POST", body: "{}" });
check(unauth.status === 401 || unauth.status === 307 || unauth.status === 302, `no session is refused (${unauth.status})`);

const a = await turn("How many leads are there in total, in all campaigns? Use list_leads with limit 100. Answer with one number in digits.");
check(a.tools.includes("list_leads") && a.done, "turn 1 calls list_leads and is saved");
const number = /\d+/.exec(a.text)?.[0];
// Turn 2 can only answer from turn 1, so a correct answer shows that the chat continues.
const b = await turn("What number did you tell me in your last answer? Reply with the digits only. Do not call any tool.", a.thread);
check(Boolean(number) && b.text.includes(number!) && b.tools.length === 0 && b.done, `turn 2 continues the same chat (${number})`);
const detail = await (await fetch(`${BASE}/api/chat/${a.thread}`, { headers: { cookie } })).json();
check(detail.messages?.length === 4, `thread has 4 saved messages (${detail.messages?.length})`);
const del = await fetch(`${BASE}/api/chat/${a.thread}`, { method: "DELETE", headers: { cookie } });
check(del.ok, "thread can be deleted");
console.log(results.every(Boolean) ? "\nAll chat checks passed." : "\nSome chat checks FAILED.");
process.exit(results.every(Boolean) ? 0 : 1);
