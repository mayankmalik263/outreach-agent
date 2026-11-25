import { cookies } from "next/headers";
import { googleAuthUrl } from "@/lib/gmail";

export async function GET() {
  const state = crypto.randomUUID();
  (await cookies()).set("oauth_state", state, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 600 });
  return Response.redirect(googleAuthUrl(state));
}
