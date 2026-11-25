// Reads a required environment variable. Throws a clear error when it is missing.
export function env(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing environment variable ${name}. Add it to .env.local.`);
  }
  return value;
}

export function dailyCap(): number {
  const cap = Number(process.env.DAILY_CAP ?? 20);
  return Number.isFinite(cap) && cap > 0 ? Math.min(cap, 50) : 20;
}
