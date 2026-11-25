import { checkAuthorize, createCode, OAuthError } from "@/lib/oauth";

// The consent form posts here. The proxy requires the owner's session for this path,
// and the SameSite=Lax cookie means another site cannot post this form for you.
export async function POST(request: Request) {
  const p = Object.fromEntries((await request.formData()).entries()) as Record<string, string>;
  try {
    await checkAuthorize(p);
  } catch (e) {
    const msg = e instanceof OAuthError ? e.message : String(e);
    return Response.json({ error: "invalid_request", error_description: msg }, { status: 400 });
  }

  const target = new URL(p.redirect_uri);
  if (p.decision === "allow") {
    const code = await createCode({ client_id: p.client_id, redirect_uri: p.redirect_uri, code_challenge: p.code_challenge });
    target.searchParams.set("code", code);
  } else {
    target.searchParams.set("error", "access_denied");
  }
  if (p.state) target.searchParams.set("state", p.state);
  return Response.redirect(target.toString(), 303);
}
