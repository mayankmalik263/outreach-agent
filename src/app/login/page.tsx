// This page reads the URL query on each request, so it cannot have a static shell.
export const instant = false;

export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string; next?: string }> }) {
  const { error, next } = await searchParams;
  const href = `/api/auth/login${next ? `?next=${encodeURIComponent(next)}` : ""}`;
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-sm flex-col justify-center px-6">
      <div className="rounded-[26px] bg-card p-7 shadow-dune">
        <h1 className="text-[34px] font-normal leading-tight tracking-[-0.03em]">Outreach Agent</h1>
        <p className="mt-3 text-sm text-muted">Private app. Only the owner can sign in. This also connects your Gmail, so the app can send the emails you approve. It cannot read your emails.</p>
        {error && <p className="mt-4 rounded-[14px] bg-peach px-4 py-2.5 text-sm text-warn">{error}</p>}
        <a href={href} className="mt-6 flex min-h-12 items-center justify-center rounded-full bg-ink px-5 text-sm font-medium text-white no-underline hover:bg-ink/85">
          Continue with Google
        </a>
      </div>
    </main>
  );
}
