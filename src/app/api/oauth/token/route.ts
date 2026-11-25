import { exchangeCode, OAuthError, refreshTokens } from "@/lib/oauth";

async function params(request: Request): Promise<Record<string, string | undefined>> {
  const type = request.headers.get("content-type") ?? "";
  if (type.includes("application/json")) return request.json();
  return Object.fromEntries(new URLSearchParams(await request.text()));
}

export async function POST(request: Request) {
  const headers = { "Cache-Control": "no-store", Pragma: "no-cache" };
  try {
    const p = await params(request);
    if (p.grant_type === "authorization_code") return Response.json(await exchangeCode(p), { headers });
    if (p.grant_type === "refresh_token") return Response.json(await refreshTokens(p), { headers });
    throw new OAuthError("unsupported_grant_type", "grant_type must be authorization_code or refresh_token.");
  } catch (e) {
    const err = e instanceof OAuthError ? e : new OAuthError("server_error", String(e), 500);
    return Response.json({ error: err.code, error_description: err.message }, { status: err.status, headers });
  }
}
