/* eslint-disable @typescript-eslint/no-explicit-any -- provider and Google JSON responses are untyped; fields are checked at use. */
import { db } from "./db";
import { env } from "./env";

// gmail.send lets the app send mail. gmail.metadata lets it see who wrote each message in a thread
// (for the reply check), but NOT the text of any email.
export const SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
export const METADATA_SCOPE = "https://www.googleapis.com/auth/gmail.metadata";
const GMAIL_SCOPES = ["openid", "email", SEND_SCOPE, METADATA_SCOPE];
// Owner sign-in only needs the email address.
const SIGNIN_SCOPES = ["openid", "email"];

export function appUrl(): string {
  return env("APP_URL").replace(/\/$/, "");
}

const gmailRedirect = () => `${appUrl()}/api/google/callback`;
const signinRedirect = () => `${appUrl()}/api/auth/callback`;

function authUrl(scopes: string[], redirectUri: string, state: string, offline: boolean): string {
  const params = new URLSearchParams({
    client_id: env("GOOGLE_CLIENT_ID"),
    redirect_uri: redirectUri,
    response_type: "code",
    scope: scopes.join(" "),
    state,
    ...(offline ? { access_type: "offline", prompt: "consent" } : { prompt: "select_account" }),
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

export const googleAuthUrl = (state: string) => authUrl(GMAIL_SCOPES, gmailRedirect(), state, true);
export const signInUrl = (state: string) => authUrl(SIGNIN_SCOPES, signinRedirect(), state, false);

async function userEmail(accessToken: string): Promise<string> {
  const info = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
  }).then((r) => r.json());
  if (!info.email || info.email_verified === false) throw new Error("Google did not return a verified email.");
  return String(info.email).toLowerCase();
}

// Owner sign-in: returns the verified Google email of the person who signed in.
export async function signInEmail(code: string): Promise<string> {
  const tokens = await tokenRequest({ code, grant_type: "authorization_code", redirect_uri: signinRedirect() });
  return userEmail(tokens.access_token);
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
  if (!res.ok) throw new Error(`Google token error: ${json.error_description ?? json.error}`);
  return json;
}

// Called by the OAuth callback. Saves the refresh token and the account email.
export async function connectGmail(code: string): Promise<string> {
  const tokens = await tokenRequest({
    code,
    grant_type: "authorization_code",
    redirect_uri: gmailRedirect(),
  });
  if (!tokens.refresh_token) {
    throw new Error("Google did not return a refresh token. Remove the app at myaccount.google.com/permissions and connect again.");
  }
  const email = await userEmail(tokens.access_token);
  const { error } = await db()
    .from("gmail_accounts")
    .upsert({
      id: 1,
      email,
      refresh_token: tokens.refresh_token,
      scopes: typeof tokens.scope === "string" ? tokens.scope : null,
      updated_at: new Date().toISOString(),
    });
  if (error) throw new Error(`Could not save the Gmail account: ${error.message}`);
  return email;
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
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`Gmail send failed: ${json.error?.message ?? res.status}`);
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
