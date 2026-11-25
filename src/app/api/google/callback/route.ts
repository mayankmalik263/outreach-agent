import { cookies } from "next/headers";
import { connectGmail } from "@/lib/gmail";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const jar = await cookies();
  const expected = jar.get("oauth_state")?.value;
  jar.delete("oauth_state");
  const home = new URL("/", url.origin);

  if (url.searchParams.get("error")) {
    home.searchParams.set("gmail_error", url.searchParams.get("error")!);
    return Response.redirect(home);
  }
  const code = url.searchParams.get("code");
  if (!code || !expected || url.searchParams.get("state") !== expected) {
    home.searchParams.set("gmail_error", "Invalid sign-in state. Try again.");
    return Response.redirect(home);
  }
  try {
    await connectGmail(code);
  } catch (e) {
    home.searchParams.set("gmail_error", e instanceof Error ? e.message : String(e));
  }
  return Response.redirect(home);
}
