// A minimal OAuth 2.1 server (PKCE, dynamic client registration) for the Claude connector.
// Claude registers itself, sends Mayank to the consent page, and gets a bearer token for /api/mcp.
// Only the signed-in owner can approve a client. Tokens are stored as SHA-256 hashes.
import { createHash, randomBytes } from "node:crypto";
import { db } from "./db";
import { appUrl } from "./gmail";

const CODE_TTL_S = 5 * 60;
const ACCESS_TTL_S = 60 * 60;
const REFRESH_TTL_S = 90 * 24 * 60 * 60;

export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const inSeconds = (s: number) => new Date(Date.now() + s * 1000).toISOString();

export class OAuthError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

export function authServerMetadata() {
  const base = appUrl();
  return {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/api/oauth/token`,
    registration_endpoint: `${base}/api/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["outreach"],
  };
}

export function protectedResourceMetadata() {
  const base = appUrl();
  return {
    resource: `${base}/api/mcp`,
    authorization_servers: [base],
    bearer_methods_supported: ["header"],
    scopes_supported: ["outreach"],
    resource_name: "Outreach Agent",
  };
}

function validRedirect(uri: string): boolean {
  try {
    const u = new URL(uri);
    if (u.hash) return false;
    if (u.protocol === "https:") return true;
    return u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  } catch {
    return false;
  }
}

export async function registerClient(body: { client_name?: unknown; redirect_uris?: unknown }) {
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((u): u is string => typeof u === "string") : [];
  if (!uris.length || uris.length > 10 || !uris.every(validRedirect)) {
    throw new OAuthError("invalid_redirect_uri", "redirect_uris must be 1–10 https (or localhost) URLs.");
  }
  const client = {
    client_id: randomToken(16),
    client_name: typeof body.client_name === "string" ? body.client_name.slice(0, 100) : "MCP client",
    redirect_uris: uris,
  };
  const { error } = await db().from("oauth_clients").insert(client);
  if (error) throw new OAuthError("server_error", error.message, 500);
  return {
    ...client,
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    client_id_issued_at: Math.floor(Date.now() / 1000),
  };
}

export async function getClient(clientId: string) {
  const { data } = await db().from("oauth_clients").select("*").eq("client_id", clientId).maybeSingle();
  return data as { client_id: string; client_name: string; redirect_uris: string[] } | null;
}

export type AuthorizeRequest = {
  client_id: string;
  redirect_uri: string;
  code_challenge: string;
  state?: string;
};

// Checks an authorize request. Returns the client, or throws when the request is not safe to redirect.
export async function checkAuthorize(p: Record<string, string | undefined>) {
  if (p.response_type !== "code") throw new OAuthError("unsupported_response_type", "response_type must be code.");
  const client = p.client_id ? await getClient(p.client_id) : null;
  if (!client) throw new OAuthError("invalid_client", "Unknown client_id.");
  if (!p.redirect_uri || !client.redirect_uris.includes(p.redirect_uri)) {
    throw new OAuthError("invalid_request", "redirect_uri does not match the registered client.");
  }
  if (!p.code_challenge || p.code_challenge_method !== "S256") {
    throw new OAuthError("invalid_request", "PKCE with S256 is required.");
  }
  return client;
}

export async function createCode(r: AuthorizeRequest): Promise<string> {
  const code = randomToken();
  const { error } = await db().from("oauth_codes").insert({
    code_hash: sha256(code),
    client_id: r.client_id,
    redirect_uri: r.redirect_uri,
    code_challenge: r.code_challenge,
    expires_at: inSeconds(CODE_TTL_S),
  });
  if (error) throw new OAuthError("server_error", error.message, 500);
  return code;
}

async function issueTokens(clientId: string) {
  const access = randomToken();
  const refresh = randomToken();
  const { error } = await db().from("oauth_tokens").insert([
    { token_hash: sha256(access), kind: "access", client_id: clientId, expires_at: inSeconds(ACCESS_TTL_S) },
    { token_hash: sha256(refresh), kind: "refresh", client_id: clientId, expires_at: inSeconds(REFRESH_TTL_S) },
  ]);
  if (error) throw new OAuthError("server_error", error.message, 500);
  return { access_token: access, token_type: "Bearer", expires_in: ACCESS_TTL_S, refresh_token: refresh, scope: "outreach" };
}

export async function exchangeCode(p: Record<string, string | undefined>) {
  if (!p.code || !p.client_id || !p.redirect_uri || !p.code_verifier) {
    throw new OAuthError("invalid_request", "code, client_id, redirect_uri, and code_verifier are required.");
  }
  // Mark the code as used in the same step, so it works only once.
  const { data } = await db()
    .from("oauth_codes")
    .update({ used: true })
    .eq("code_hash", sha256(p.code))
    .eq("used", false)
    .select("*")
    .maybeSingle();
  if (!data) throw new OAuthError("invalid_grant", "Invalid or used code.");
  const challenge = createHash("sha256").update(p.code_verifier).digest("base64url");
  if (
    data.client_id !== p.client_id ||
    data.redirect_uri !== p.redirect_uri ||
    new Date(data.expires_at) < new Date() ||
    data.code_challenge !== challenge
  ) {
    throw new OAuthError("invalid_grant", "The code does not match this request.");
  }
  return issueTokens(p.client_id);
}

export async function refreshTokens(p: Record<string, string | undefined>) {
  if (!p.refresh_token || !p.client_id) throw new OAuthError("invalid_request", "refresh_token and client_id are required.");
  // Refresh tokens rotate: the old one is revoked when it is used.
  const { data } = await db()
    .from("oauth_tokens")
    .update({ revoked: true })
    .eq("token_hash", sha256(p.refresh_token))
    .eq("kind", "refresh")
    .eq("revoked", false)
    .select("*")
    .maybeSingle();
  if (!data || data.client_id !== p.client_id || new Date(data.expires_at) < new Date()) {
    throw new OAuthError("invalid_grant", "Invalid refresh token.");
  }
  return issueTokens(p.client_id);
}

export async function verifyAccessToken(header: string | null): Promise<boolean> {
  const token = header?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return false;
  const { data } = await db()
    .from("oauth_tokens")
    .select("expires_at, revoked")
    .eq("token_hash", sha256(token))
    .eq("kind", "access")
    .maybeSingle();
  return Boolean(data && !data.revoked && new Date(data.expires_at) > new Date());
}
