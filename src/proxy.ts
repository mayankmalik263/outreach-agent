import { NextResponse, type NextRequest } from "next/server";
import { readSession, SESSION_COOKIE } from "@/lib/session";

// These paths check their own credentials (Google sign-in, OAuth, bearer tokens, cron secret).
const PUBLIC = [
  "/login",
  "/api/auth/",
  "/.well-known/",
  "/api/well-known/",
  "/api/oauth/register",
  "/api/oauth/token",
  "/api/mcp",
  "/api/queue/tick",
  // Free sample pages are public, so leads can open them from the email.
  "/s/",
];

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (PUBLIC.some((p) => pathname === p || pathname.startsWith(p.endsWith("/") ? p : `${p}/`))) {
    return NextResponse.next();
  }
  if (readSession(request.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  }
  const login = new URL("/login", request.url);
  login.searchParams.set("next", `${pathname}${search}`);
  return NextResponse.redirect(login);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|ico)$).*)"],
};
