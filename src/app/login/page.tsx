// This page reads the URL query on each request, so it cannot have a static shell.
export const instant = false;

export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string; next?: string }> }) {
  const { error, next } = await searchParams;
  const href = `/api/auth/login${next ? `?next=${encodeURIComponent(next)}` : ""}`;
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-sm flex-col justify-center px-6">
      <h1 className="text-2xl font-semibold tracking-tight">Outreach Agent</h1>
      <p className="mt-2 text-sm opacity-60">Private app. Only the owner can sign in.</p>
      {error && (
        <p className="mt-6 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
          {error}
        </p>
      )}
      <a href={href} className="mt-6 rounded-lg bg-foreground px-4 py-2.5 text-center text-sm font-medium text-background">
        Sign in with Google
      </a>
    </main>
  );
}
