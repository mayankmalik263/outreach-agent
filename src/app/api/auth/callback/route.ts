import { cookies } from "next/headers";
import { appUrl, saveGmail, signIn } from "@/lib/gmail";
import { cookieOptions, createSession, ownerEmail, SESSION_COOKIE } from "@/lib/session";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const jar = await cookies();
  const expected = jar.get("signin_state")?.value;
  const next = jar.get("signin_next")?.value ?? "/";
  jar.delete("signin_state");
  jar.delete("signin_next");

  const fail = (msg: string) => Response.redirect(`${appUrl()}/login?error=${encodeURIComponent(msg)}`);
  const code = url.searchParams.get("code");
  if (!code || !expected || url.searchParams.get("state") !== expected) return fail("Sign-in expired. Try again.");

  try {
    const google = await signIn(code);
    // The owner check comes first: no other account can replace the Gmail connection.
    if (google.email !== ownerEmail()) return fail(`${google.email} is not allowed to use this app.`);
    const session = createSession(google.email);
    jar.set(SESSION_COOKIE, session.value, cookieOptions(session.maxAge));
    const problem = await saveGmail(google);
    return Response.redirect(problem ? `${appUrl()}/?gmail_error=${encodeURIComponent(problem)}` : `${appUrl()}${next}`);
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
}
