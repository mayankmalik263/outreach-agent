import { cookies } from "next/headers";
import { appUrl } from "@/lib/gmail";
import { SESSION_COOKIE } from "@/lib/session";

export async function POST() {
  (await cookies()).delete(SESSION_COOKIE);
  return Response.redirect(`${appUrl()}/login`, 303);
}
