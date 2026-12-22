// End-to-end test of the Claude connector flow against a running app:
// register client -> owner consent -> code -> token (PKCE) -> MCP tools/list -> list_leads -> refresh.
// It signs the owner session with SESSION_SECRET from .env.local, so it only works where you hold that secret.
// Run: npx tsx scripts/test-oauth.mts [base-url]
import { config } from "dotenv";
import { createHash, randomBytes } from "node:crypto";
import { createSession, SESSION_COOKIE } from "../src/lib/session";

config({ path: ".env.local", quiet: true });
const BASE = process.argv[2] ?? "http://localhost:3001";
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";

function check(ok: boolean, label: string, detail?: unknown) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail !== undefined && !ok ? `  ${JSON.stringify(detail)}` : ""}`);
  if (!ok) process.exitCode = 1;
  return ok;
}

const reg = await fetch(`${BASE}/api/oauth/register`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ client_name: "Test client", redirect_uris: [REDIRECT] }),
}).then((r) => r.json());
if (!check(Boolean(reg.client_id), "register client", reg)) process.exit(1);

const bad = await fetch(`${BASE}/api/oauth/register`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ redirect_uris: ["http://evil.example.com/cb"] }),
});
check(bad.status === 400, "reject a non-https redirect URI");

const verifier = randomBytes(32).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");
const form = new URLSearchParams({
  client_id: reg.client_id,
  redirect_uri: REDIRECT,
  code_challenge: challenge,
  code_challenge_method: "S256",
  response_type: "code",
  state: "xyz",
  decision: "allow",
});

const noSession = await fetch(`${BASE}/api/oauth/authorize`, { method: "POST", body: form, redirect: "manual" });
check(noSession.status === 401, "consent needs the owner session");

const cookie = `${SESSION_COOKIE}=${createSession(process.env.OWNER_EMAIL!.toLowerCase()).value}`;
const consent = await fetch(`${BASE}/api/oauth/authorize`, { method: "POST", body: form, headers: { cookie }, redirect: "manual" });
const location = new URL(consent.headers.get("location") ?? "about:blank");
const code = location.searchParams.get("code");
check(consent.status === 303 && Boolean(code) && location.searchParams.get("state") === "xyz", "consent returns a code", consent.status);

const tokenReq = (body: Record<string, string>) =>
  fetch(`${BASE}/api/oauth/token`, { method: "POST", body: new URLSearchParams(body) }).then(async (r) => ({ status: r.status, json: await r.json() }));

const wrong = await tokenReq({ grant_type: "authorization_code", code: code!, client_id: reg.client_id, redirect_uri: REDIRECT, code_verifier: "wrong-verifier-wrong-verifier-wrong-verifier" });
check(wrong.status === 400, "wrong PKCE verifier is rejected (and burns the code)");

// Get a fresh code, since the failed attempt used up the first one.
const consent2 = await fetch(`${BASE}/api/oauth/authorize`, { method: "POST", body: form, headers: { cookie }, redirect: "manual" });
const code2 = new URL(consent2.headers.get("location")!).searchParams.get("code")!;
const tok = await tokenReq({ grant_type: "authorization_code", code: code2, client_id: reg.client_id, redirect_uri: REDIRECT, code_verifier: verifier });
check(tok.status === 200 && Boolean(tok.json.access_token), "token exchange with PKCE", tok.json);
const reuse = await tokenReq({ grant_type: "authorization_code", code: code2, client_id: reg.client_id, redirect_uri: REDIRECT, code_verifier: verifier });
check(reuse.status === 400, "a code works only once");

const mcp = (token: string, body: unknown) =>
  fetch(`${BASE}/api/mcp`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));

const init = await mcp(tok.json.access_token, {
  jsonrpc: "2.0", id: 1, method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } },
});
check(init.status === 200 && init.json?.result?.serverInfo?.name === "outreach-agent", "MCP initialize", init);

const list = await mcp(tok.json.access_token, { jsonrpc: "2.0", id: 2, method: "tools/list" });
const names = (list.json?.result?.tools ?? []).map((t: { name: string }) => t.name);
// The key tools must be there, and no tool may approve or send (only the dashboard does that).
const needed = ["get_writing_brief", "find_leads", "scan_business", "save_problems", "save_draft", "save_followup", "check_replies"];
const unsafe = names.filter((n: string) => /approve|send/.test(n));
check(needed.every((n) => names.includes(n)) && unsafe.length === 0, `MCP tools/list: ${names.length} tools, none can approve or send`, { names, unsafe });

const call = await mcp(tok.json.access_token, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_leads", arguments: { limit: 3 } } });
const text = call.json?.result?.content?.[0]?.text ?? "";
check(text.includes("daily_cap"), "MCP tools/call list_leads", call);

const badTok = await mcp("not-a-real-token", { jsonrpc: "2.0", id: 4, method: "tools/list" });
check(badTok.status === 401, "a fake token is rejected");

const ref = await tokenReq({ grant_type: "refresh_token", refresh_token: tok.json.refresh_token, client_id: reg.client_id });
check(ref.status === 200 && Boolean(ref.json.access_token), "refresh token works", ref.json);
const refAgain = await tokenReq({ grant_type: "refresh_token", refresh_token: tok.json.refresh_token, client_id: reg.client_id });
check(refAgain.status === 400, "an old refresh token is rejected after rotation");
