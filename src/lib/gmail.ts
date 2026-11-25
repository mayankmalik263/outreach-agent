/* eslint-disable @typescript-eslint/no-explicit-any -- provider and Google JSON responses are untyped; fields are checked at use. */
import { db } from "./db";
import { env } from "./env";

// gmail.send only lets the app send mail. It cannot read your inbox.
const GMAIL_SCOPES = ["openid", "email", "https://www.googleapis.com/auth/gmail.send"];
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
    .upsert({ id: 1, email, refresh_token: tokens.refresh_token, updated_at: new Date().toISOString() });
  if (error) throw new Error(`Could not save the Gmail account: ${error.message}`);
  return email;
}

export async function connectedGmail(): Promise<{ email: string; refresh_token: string } | null> {
  const { data } = await db().from("gmail_accounts").select("email, refresh_token").eq("id", 1).maybeSingle();
  return data ?? null;
}

function encodeHeader(value: string): string {
  // RFC 2047 encoding for subjects and names with non-ASCII characters.
  return /^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

function base64url(input: string): string {
  return Buffer.from(input, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sendEmail(msg: { to: string; subject: string; body: string }): Promise<{ id: string; threadId: string }> {
  const account = await connectedGmail();
  if (!account) throw new Error("Gmail is not connected. Open the dashboard and click Connect Gmail.");
  const { access_token } = await tokenRequest({
    refresh_token: account.refresh_token,
    grant_type: "refresh_token",
  });
  const fromName = process.env.SENDER_NAME ?? "";
  const from = fromName ? `${encodeHeader(fromName)} <${account.email}>` : account.email;
  const raw = [
    `From: ${from}`,
    `To: ${msg.to}`,
    `Subject: ${encodeHeader(msg.subject)}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    msg.body.replace(/\r?\n/g, "\r\n"),
  ].join("\r\n");
  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw: base64url(raw) }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`Gmail send failed: ${json.error?.message ?? res.status}`);
  return { id: json.id, threadId: json.threadId };
}
