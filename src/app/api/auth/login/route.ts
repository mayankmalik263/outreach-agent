import { cookies } from "next/headers";
import { signInUrl } from "@/lib/gmail";

export async function GET(request: Request) {
  const next = new URL(request.url).searchParams.get("next") ?? "/";
  const state = crypto.randomUUID();
  const jar = await cookies();
  const opts = { httpOnly: true, sameSite: "lax" as const, path: "/", maxAge: 600, secure: process.env.NODE_ENV === "production" };
  jar.set("signin_state", state, opts);
  // Only same-site paths are allowed, so the login cannot redirect to another site.
  jar.set("signin_next", next.startsWith("/") && !next.startsWith("//") ? next : "/", opts);
  return Response.redirect(signInUrl(state));
}
