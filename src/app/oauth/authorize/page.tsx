// This page reads the URL query on each request, so it cannot have a static shell.
export const instant = false;

import { checkAuthorize, OAuthError } from "@/lib/oauth";

type Params = Record<string, string | undefined>;

// Consent page. The proxy makes sure only the signed-in owner can see it.
export default async function Authorize({ searchParams }: { searchParams: Promise<Params> }) {
  const p = await searchParams;
  let clientName = "";
  let problem: string | null = null;
  try {
    clientName = (await checkAuthorize(p)).client_name;
  } catch (e) {
    problem = e instanceof OAuthError ? e.message : String(e);
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-6">
      <h1 className="text-[30px] font-normal tracking-[-0.03em]">Connect to Outreach Agent</h1>
      {problem ? (
        <p className="mt-6 rounded-[14px] bg-peach px-4 py-2.5 text-sm text-warn">
          This connection request is not valid: {problem}
        </p>
      ) : (
        <>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            <strong>{clientName}</strong> wants to use your Outreach Agent tools. It will be able to find leads, find emails,
            research companies, and save drafts. It can <strong>not</strong> approve or send emails. Only you can, in the
            dashboard.
          </p>
          <p className="mt-3 font-mono text-xs text-muted">Redirects to: {p.redirect_uri ? new URL(p.redirect_uri).host : ""}</p>
          <form method="post" action="/api/oauth/authorize" className="mt-6 flex gap-2">
            {["client_id", "redirect_uri", "code_challenge", "code_challenge_method", "response_type", "state"].map((k) =>
              p[k] !== undefined ? <input key={k} type="hidden" name={k} value={p[k]} /> : null,
            )}
            <button name="decision" value="allow" className="min-h-12 flex-1 rounded-full bg-ink px-5 text-sm font-medium text-white hover:bg-ink/85">
              Allow
            </button>
            <button name="decision" value="deny" className="min-h-12 flex-1 rounded-full bg-card px-5 text-sm shadow-float hover:bg-tint">
              Deny
            </button>
          </form>
        </>
      )}
    </main>
  );
}
