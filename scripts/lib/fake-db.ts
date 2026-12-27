// A small in-memory stand-in for Supabase (PostgREST) and Gmail, for tests only.
// It supports only the filters that this app uses. Any other request throws, so a test can never reach a real service.
/* eslint-disable @typescript-eslint/no-explicit-any -- test rows are plain objects. */
export type Tables = Record<string, any[]>;
// Tests change these to play an ended Gmail connection or a Google sign-in.
export const google = { expired: false, email: "me@test.com", scope: "openid email https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.metadata" };
export const FAKE_URL = "http://fake-supabase.test";

const same = (a: any, b: string) => String(a) === b || (typeof a === "string" && !Number.isNaN(Date.parse(b)) && Date.parse(a) === Date.parse(b));
const cmp = (a: any, b: string) => (Number.isNaN(Date.parse(a)) ? Number(a) - Number(b) : Date.parse(a) - Date.parse(b));

function matches(row: any, key: string, filter: string): boolean {
  const v = row[key] ?? null;
  const [op, ...rest] = filter.split(".");
  const arg = rest.join(".");
  if (op === "not") return !matches(row, key, arg);
  if (op === "is") return arg === "null" ? v === null : String(v) === arg;
  if (op === "eq") return v !== null && same(v, arg);
  if (op === "neq") return v !== null && !same(v, arg);
  if (op === "in") return arg.slice(1, -1).split(",").map((x) => x.replace(/^"|"$/g, "")).includes(String(v));
  if (op === "cs") return (JSON.parse(arg) as any[]).every((want) => (v ?? []).some((have: any) => Object.entries(want).every(([k, x]) => have[k] === x)));
  if (v === null) return false;
  if (op === "gt") return cmp(v, arg) > 0;
  if (op === "gte") return cmp(v, arg) >= 0;
  if (op === "lte") return cmp(v, arg) <= 0;
  throw new Error(`fake-db: filter ${op} is not supported`);
}

export function fakeRest(t: Tables, url: URL, method: string, headers: Headers, body: any): Response {
  const name = url.pathname.split("/rest/v1/")[1];
  if (name === "rpc/sent_count_today") {
    const day = Date.now() - 12 * 3600_000;
    return Response.json([...t.leads, ...t.followups].filter((r) => r.sent_at && Date.parse(r.sent_at) > day).length);
  }
  const table = (t[name] ??= []);
  let rows = table;
  for (const [k, v] of url.searchParams) if (!["select", "order", "limit", "offset", "on_conflict", "columns"].includes(k)) rows = rows.filter((r) => matches(r, k, v));
  if (method === "PATCH") rows.forEach((r) => Object.assign(r, body));
  if (method === "DELETE") t[name] = table.filter((r) => !rows.includes(r));
  if (method === "POST") {
    rows = (Array.isArray(body) ? body : [body]).map((r) => {
      const old = table.find((x) => (r.key ? x.key === r.key : r.id !== undefined && x.id === r.id));
      if (old) return Object.assign(old, r);
      const at = new Date().toISOString();
      const made = { id: crypto.randomUUID(), created_at: at, updated_at: at, ...(name === "followups" ? { status: "drafted" } : {}), ...r };
      table.push(made);
      return made;
    });
  }
  for (const part of (url.searchParams.get("order") ?? "").split(",").filter(Boolean).reverse()) {
    const [k, dir] = part.split(".");
    rows = [...rows].sort((a, b) => (dir === "desc" ? -1 : 1) * String(a[k] ?? "").localeCompare(String(b[k] ?? "")));
  }
  const total = rows.length;
  rows = rows.slice(0, Number(url.searchParams.get("limit") ?? 1000));
  const range = { "content-range": `0-${rows.length}/${total}` };
  if (method === "HEAD") return new Response(null, { headers: range });
  if (headers.get("accept")?.includes("pgrst.object")) {
    return rows.length === 1 ? Response.json(rows[0]) : Response.json({ code: "PGRST116", message: "not one row", details: "", hint: "" }, { status: 406 });
  }
  return Response.json(rows, { headers: range });
}

// Replaces fetch. Returns the list of emails that "Gmail" got.
export function installFakes(t: Tables): Array<{ raw: string; threadId?: string }> {
  const outbox: Array<{ raw: string; threadId?: string }> = [];
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url ?? String(input));
    const method = (init.method ?? "GET").toUpperCase();
    if (url.origin === FAKE_URL) return fakeRest(t, url, method, new Headers(init.headers), init.body ? JSON.parse(init.body) : null);
    if (url.host === "oauth2.googleapis.com") {
      if (new URLSearchParams(init.body).get("grant_type") === "authorization_code") return Response.json({ access_token: "fake", refresh_token: "new-key", scope: google.scope });
      return google.expired ? Response.json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, { status: 400 }) : Response.json({ access_token: "fake" });
    }
    if (url.host === "openidconnect.googleapis.com") return Response.json({ email: google.email, email_verified: true });
    if (url.host === "gmail.googleapis.com" && url.pathname.endsWith("/messages/send")) {
      const m = JSON.parse(init.body);
      outbox.push({ raw: Buffer.from(m.raw, "base64url").toString("utf8"), threadId: m.threadId });
      return Response.json({ id: `m${outbox.length}`, threadId: m.threadId ?? `t${outbox.length}` });
    }
    throw new Error(`fake-db: blocked a real request to ${url.host}`);
  }) as typeof fetch;
  return outbox;
}
