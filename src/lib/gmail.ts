/* eslint-disable @typescript-eslint/no-explicit-any -- provider and Google JSON responses are untyped; fields are checked at use. */
import { db } from "./db";
import { env } from "./env";
import { MAYBE_SENT } from "./stages";

// gmail.send lets the app send mail. gmail.metadata lets it see who wrote each message in a thread
// (for the reply check), but NOT the text of any email.
export const SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
export const METADATA_SCOPE = "https://www.googleapis.com/auth/gmail.metadata";
// One Google step signs the owner in and connects their Gmail.
const SCOPES = ["openid", "email", SEND_SCOPE, METADATA_SCOPE];

export function appUrl(): string {
  return env("APP_URL").replace(/\/$/, "");
}

const signinRedirect = () => `${appUrl()}/api/auth/callback`;

export function signInUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: env("GOOGLE_CLIENT_ID"),
    redirect_uri: signinRedirect(),
    response_type: "code",
    scope: SCOPES.join(" "),
    state,
    // Google gives the long-term key for Gmail (refresh token) only with these two settings.
    access_type: "offline",
    prompt: "select_account consent",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

async function userEmail(accessToken: string): Promise<string> {
  const info = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
  }).then((r) => r.json());
  if (!info.email || info.email_verified === false) throw new Error("Google did not return a verified email.");
  return String(info.email).toLowerCase();
}

export type SignIn = { email: string; refreshToken: string | null; scopes: string };

export async function signIn(code: string): Promise<SignIn> {
  const tokens = await tokenRequest({ code, grant_type: "authorization_code", redirect_uri: signinRedirect() });
  return { email: await userEmail(tokens.access_token), refreshToken: tokens.refresh_token ?? null, scopes: String(tokens.scope ?? "") };
}

// Google ended the connection: 7 days in Testing mode, a password change, or access removed by the owner.
export class GmailExpired extends Error {
  constructor() {
    super("Google ended the Gmail connection. Click Connect Gmail again in the dashboard.");
  }
}

async function tokenRequest(body: Record<string, string>): Promise<any> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env("GOOGLE_CLIENT_ID"),
      client_secret: env("GOOGLE_CLIENT_SECRET"),
      ...body,
    }),
  });
  const json = await res.json();
  if (json.error === "invalid_grant" && body.grant_type === "refresh_token") throw new GmailExpired();
  if (!res.ok) throw new Error(`Google token error: ${json.error_description ?? json.error}`);
  return json;
}

const EXPIRED_KEY = "gmail_expired_at";

// Called after the owner check. Returns a problem to show, or null when Gmail is connected.
export async function saveGmail(s: SignIn): Promise<string | null> {
  // On the Google page, the user can leave out the Gmail permission.
  if (!s.scopes.includes(SEND_SCOPE)) return "You are signed in, but the app cannot send. Connect again and tick the Gmail boxes on the Google page.";
  if (!s.refreshToken) return "Google did not return a long-term key. Remove the app at myaccount.google.com/permissions and connect again.";
  const { error } = await db()
    .from("gmail_accounts")
    .upsert({ id: 1, email: s.email, refresh_token: s.refreshToken, scopes: s.scopes, updated_at: new Date().toISOString() });
  if (error) return `Could not save the Gmail account: ${error.message}`;
  const cleared = await db().from("app_state").delete().eq("key", EXPIRED_KEY);
  return cleared.error ? `Could not save the Gmail state: ${cleared.error.message}` : null;
}

export async function gmailExpired(): Promise<boolean> {
  const { data } = await db().from("app_state").select("value").eq("key", EXPIRED_KEY).maybeSingle();
  return Boolean(data);
}

// The queue calls this before it takes an email, so an ended connection does not turn approved emails into failed ones.
export async function gmailReady(): Promise<boolean> {
  const account = await connectedGmail();
  if (!account) return false;
  try {
    await accessToken(account);
    return true;
  } catch (e) {
    if (!(e instanceof GmailExpired)) throw e;
    await db().from("app_state").upsert({ key: EXPIRED_KEY, value: new Date().toISOString() });
    return false;
  }
}

export type GmailAccount = { email: string; refresh_token: string; scopes: string | null };

export async function connectedGmail(): Promise<GmailAccount | null> {
  const { data, error } = await db().from("gmail_accounts").select("email, refresh_token, scopes").eq("id", 1).maybeSingle();
  if (error && /scopes/.test(error.message)) {
    // Migration 003 is not applied yet. Fall back to the old columns.
    const old = await db().from("gmail_accounts").select("email, refresh_token").eq("id", 1).maybeSingle();
    return old.data ? { ...old.data, scopes: null } : null;
  }
  return data ?? null;
}

export const canReadMetadata = (a: GmailAccount | null) => Boolean(a?.scopes?.includes(METADATA_SCOPE));

async function accessToken(account: GmailAccount): Promise<string> {
  const { access_token } = await tokenRequest({ refresh_token: account.refresh_token, grant_type: "refresh_token" });
  return access_token;
}

async function gmailGet(token: string, path: string): Promise<any> {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`Gmail ${path.split("?")[0]} failed: ${json.error?.message ?? res.status}`);
  return json;
}

export type ThreadMessage = { id: string; from: string; date: number; messageId: string | null };

// Who wrote each message in a thread, and when. Needs the gmail.metadata scope. Reads no email text.
export async function threadMessages(threadId: string): Promise<ThreadMessage[]> {
  const account = await connectedGmail();
  if (!account) throw new Error("Gmail is not connected.");
  if (!canReadMetadata(account)) throw new Error("Reconnect Gmail in the dashboard to allow the reply check (gmail.metadata).");
  const token = await accessToken(account);
  const t = await gmailGet(token, `threads/${threadId}?format=metadata&metadataHeaders=From&metadataHeaders=Message-ID`);
  return ((t.messages ?? []) as any[]).map((m) => {
    const h = (name: string) => (m.payload?.headers ?? []).find((x: any) => String(x.name).toLowerCase() === name)?.value ?? null;
    return { id: m.id, from: String(h("from") ?? ""), date: Number(m.internalDate ?? 0), messageId: h("message-id") };
  });
}

function encodeHeader(value: string): string {
  // RFC 2047 encoding for subjects and names with non-ASCII characters.
  return /^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

function base64url(input: string): string {
  return Buffer.from(input, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export type OutgoingEmail = {
  to: string;
  subject: string;
  body: string;
  // For a follow-up in the same thread:
  threadId?: string | null;
  inReplyTo?: string | null;
};

export async function sendEmail(msg: OutgoingEmail): Promise<{ id: string; threadId: string; messageId: string }> {
  const account = await connectedGmail();
  if (!account) throw new Error("Gmail is not connected. Open the dashboard and click Connect Gmail.");
  const access_token = await accessToken(account);
  const fromName = process.env.SENDER_NAME ?? "";
  const from = fromName ? `${encodeHeader(fromName)} <${account.email}>` : account.email;
  // Our own Message-ID, so a follow-up can point to this email (In-Reply-To) even without read access.
  let messageId = `<${crypto.randomUUID()}@${account.email.split("@")[1] ?? "mail.local"}>`;
  const raw = [
    `From: ${from}`,
    `To: ${msg.to}`,
    `Subject: ${encodeHeader(msg.subject)}`,
    `Message-ID: ${messageId}`,
    ...(msg.inReplyTo ? [`In-Reply-To: ${msg.inReplyTo}`, `References: ${msg.inReplyTo}`] : []),
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    msg.body.replace(/\r?\n/g, "\r\n"),
  ].join("\r\n");
  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw: base64url(raw), ...(msg.threadId ? { threadId: msg.threadId } : {}) }),
  }).catch(() => null);
  const json = await res?.json().catch(() => null);
  // Only a clear "no" from Gmail means that the email did not leave.
  if (!res || res.status >= 500 || (res.ok && !json?.id)) throw new Error(MAYBE_SENT);
  if (!res.ok) throw new Error(`Gmail send failed: ${json?.error?.message ?? res.status}`);
  // Gmail can replace the Message-ID. With read access, store the real one.
  if (canReadMetadata(account)) {
    try {
      const m = await gmailGet(access_token, `messages/${json.id}?format=metadata&metadataHeaders=Message-ID`);
      const real = (m.payload?.headers ?? []).find((x: any) => String(x.name).toLowerCase() === "message-id")?.value;
      if (real) messageId = real;
    } catch {
      // Keep our own Message-ID.
    }
  }
  return { id: json.id, threadId: json.threadId, messageId };
}
