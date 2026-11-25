import { createHmac, timingSafeEqual } from "node:crypto";

// Signed session cookie for the single owner. Format: base64url(payload).signature
export const SESSION_COOKIE = "oa_session";
const MAX_AGE_S = 60 * 60 * 24 * 30; // 30 days

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET must be set (32+ random characters).");
  return s;
}

function sign(data: string): string {
  return createHmac("sha256", secret()).update(data).digest("base64url");
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function ownerEmail(): string {
  const e = process.env.OWNER_EMAIL?.trim().toLowerCase();
  if (!e) throw new Error("OWNER_EMAIL must be set.");
  return e;
}

export function createSession(email: string): { value: string; maxAge: number } {
  const payload = Buffer.from(JSON.stringify({ email, exp: Date.now() + MAX_AGE_S * 1000 })).toString("base64url");
  return { value: `${payload}.${sign(payload)}`, maxAge: MAX_AGE_S };
}

// Returns the owner email when the cookie is valid, otherwise null.
export function readSession(value: string | undefined): string | null {
  if (!value) return null;
  const [payload, sig] = value.split(".");
  if (!payload || !sig) return null;
  try {
    if (!safeEqual(sig, sign(payload))) return null;
    const { email, exp } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof exp !== "number" || exp < Date.now()) return null;
    return email === ownerEmail() ? email : null;
  } catch {
    return null;
  }
}

export function cookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge,
  };
}
