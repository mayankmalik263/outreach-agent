import { OAuthError, registerClient } from "@/lib/oauth";

// Dynamic client registration (RFC 7591). Claude calls this when you add the connector.
// Registering gives no access: Mayank must still sign in and approve on the consent page.
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    return Response.json(await registerClient(body), { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    const err = e instanceof OAuthError ? e : new OAuthError("server_error", String(e), 500);
    return Response.json({ error: err.code, error_description: err.message }, { status: err.status });
  }
}
