// Reads a required environment variable. Throws a clear error when it is missing.
export function env(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing environment variable ${name}. Add it to .env.local.`);
  }
  return value;
}

// The daily limit. With RAMP_START=YYYY-MM-DD, a new mailbox starts at 3 emails a day and gains 1 each day.
export function dailyCap(now = new Date()): number {
  const raw = Number(process.env.DAILY_CAP ?? 10);
  const cap = Number.isFinite(raw) && raw > 0 ? Math.min(raw, 50) : 10;
  const start = Date.parse(process.env.RAMP_START ?? "");
  if (Number.isNaN(start)) return cap;
  const days = Math.floor((now.getTime() - start) / 86_400_000);
  return days < 0 ? 0 : Math.min(cap, 3 + days);
}
