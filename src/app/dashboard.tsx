"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

type Lead = {
  id: string;
  campaign_id: string;
  full_name: string;
  title: string | null;
  company: string | null;
  domain: string | null;
  email: string | null;
  research: string | null;
  status: string;
  subject: string | null;
  body: string | null;
  gmail_thread_id: string | null;
  sent_at: string | null;
  error: string | null;
  updated_at: string;
};

type State = {
  leads: Lead[];
  campaigns: { id: string; name: string }[];
  gmail: string | null;
  sentToday: number;
  dailyCap: number;
  queueWaiting: number;
  nextSendAt: string | null;
  error?: string;
};

const TABS = [
  { key: "review", label: "To review", statuses: ["drafted"] },
  { key: "approved", label: "Approved", statuses: ["approved", "sending"] },
  { key: "sent", label: "Sent", statuses: ["sent", "replied"] },
  { key: "pipeline", label: "In progress", statuses: ["new", "ready"] },
  { key: "other", label: "Skipped / failed", statuses: ["no_email", "skipped", "failed", "do_not_contact"] },
] as const;

const STATUS_STYLE: Record<string, string> = {
  drafted: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200",
  approved: "bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-200",
  sending: "bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-200",
  sent: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200",
  replied: "bg-violet-100 text-violet-900 dark:bg-violet-900/40 dark:text-violet-200",
  failed: "bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-200",
};

async function fetchState(): Promise<State> {
  const res = await fetch("/api/state", { cache: "no-store" });
  if (res.status === 401) {
    window.location.href = "/login";
    return new Promise(() => {});
  }
  return res.json();
}

// While the dashboard is open, it also moves the send queue (useful on localhost, where cron cannot reach).
async function tickQueue() {
  await fetch("/api/queue/tick", { method: "POST" }).catch(() => undefined);
}

async function patchLead(id: string, patch: Record<string, string>) {
  const res = await fetch(`/api/leads/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? "Update failed");
  return json as Lead;
}

export default function Dashboard() {
  const [state, setState] = useState<State | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("review");
  const [campaign, setCampaign] = useState<string>("all");
  const [notice, setNotice] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const gmailError = new URLSearchParams(window.location.search).get("gmail_error");
    return gmailError ? `Gmail: ${gmailError}` : null;
  });

  const load = useCallback(() => {
    void fetchState().then(setState);
  }, []);

  // Poll every 15 seconds, so send progress shows without a reload.
  useEffect(() => {
    let alive = true;
    const tick = () =>
      tickQueue()
        .then(fetchState)
        .then((s) => {
          if (alive) setState(s);
        });
    tick();
    const timer = setInterval(tick, 15_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  const leads = useMemo(() => {
    if (!state?.leads) return [];
    const statuses = TABS.find((t) => t.key === tab)!.statuses as readonly string[];
    return state.leads.filter(
      (l) => statuses.includes(l.status) && (campaign === "all" || l.campaign_id === campaign),
    );
  }, [state, tab, campaign]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const t of TABS) {
      c[t.key] = (state?.leads ?? []).filter(
        (l) => (t.statuses as readonly string[]).includes(l.status) && (campaign === "all" || l.campaign_id === campaign),
      ).length;
    }
    return c;
  }, [state, campaign]);

  const campaignName = (id: string) => state?.campaigns.find((c) => c.id === id)?.name ?? "";

  if (!state) return <main className="p-10 text-sm opacity-60">Loading…</main>;
  if (state.error) {
    return (
      <main className="mx-auto max-w-2xl p-10">
        <h1 className="text-xl font-semibold">Setup needed</h1>
        <p className="mt-3 text-sm">{state.error}</p>
        <p className="mt-3 text-sm opacity-70">Follow the setup steps in README.md, then reload this page.</p>
      </main>
    );
  }

  const capReached = state.sentToday >= state.dailyCap;

  return (
    <main className="mx-auto w-full max-w-4xl px-5 py-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Outreach Agent</h1>
          <p className="mt-1 text-sm opacity-60">Claude finds and writes. You approve. The app sends it within about a minute.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {state.gmail ? (
            <span className="rounded-full border border-black/10 px-3 py-1 dark:border-white/15">
              Gmail: {state.gmail}
            </span>
          ) : (
            <a href="/api/google/connect" className="rounded-full bg-foreground px-3 py-1 text-background">
              Connect Gmail
            </a>
          )}
          <span className="rounded-full border border-black/10 px-3 py-1 tabular-nums dark:border-white/15">
            Sent today {state.sentToday}/{state.dailyCap}
          </span>
          <span
            className={`rounded-full px-3 py-1 tabular-nums ${state.queueWaiting ? "bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-200" : "border border-black/10 dark:border-white/15"}`}
            title="Approved emails go out one at a time, 45–90 seconds apart."
          >
            {capReached && state.queueWaiting ? `Queue ${state.queueWaiting} · cap reached, sends tomorrow` : `Queue ${state.queueWaiting}`}
          </span>
          <form method="post" action="/api/auth/logout">
            <button className="rounded-full px-3 py-1 opacity-60 hover:opacity-100">Sign out</button>
          </form>
        </div>
      </header>

      {notice && (
        <div className="mt-4 flex items-start justify-between gap-3 rounded-lg border border-black/10 bg-white px-4 py-3 text-sm dark:border-white/15 dark:bg-white/5">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} className="opacity-50 hover:opacity-100" aria-label="Close">
            ×
          </button>
        </div>
      )}

      <nav className="mt-6 flex flex-wrap items-center gap-1 border-b border-black/10 dark:border-white/10">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${
              tab === t.key ? "border-foreground font-medium" : "border-transparent opacity-60 hover:opacity-100"
            }`}
          >
            {t.label} <span className="tabular-nums opacity-60">{counts[t.key]}</span>
          </button>
        ))}
        <select
          value={campaign}
          onChange={(e) => setCampaign(e.target.value)}
          className="ml-auto mb-1 rounded-md border border-black/10 bg-transparent px-2 py-1 text-sm dark:border-white/15"
        >
          <option value="all">All campaigns</option>
          {state.campaigns.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </nav>

      <section className="mt-5 space-y-4">
        {leads.length === 0 ? (
          <Empty tab={tab} />
        ) : (
          leads.map((lead) => (
            <LeadCard
              key={`${lead.id}-${lead.updated_at}`}
              lead={lead}
              campaign={campaignName(lead.campaign_id)}
              onChange={load}
              onError={setNotice}
            />
          ))
        )}
      </section>
    </main>
  );
}

function Empty({ tab }: { tab: string }) {
  return (
    <div className="rounded-xl border border-dashed border-black/15 p-8 text-sm dark:border-white/15">
      {tab === "review" ? (
        <>
          <p className="font-medium">No drafts to review.</p>
          <p className="mt-2 opacity-70">Ask Claude (with the outreach-agent MCP connected), for example:</p>
          <p className="mt-2 rounded-md bg-black/5 px-3 py-2 font-mono text-xs dark:bg-white/10">
            Use outreach-agent: find 10 founders of small AI startups in Bengaluru and draft internship emails.
          </p>
        </>
      ) : (
        <p className="opacity-60">Nothing here yet.</p>
      )}
    </div>
  );
}

function LeadCard({
  lead,
  campaign,
  onChange,
  onError,
}: {
  lead: Lead;
  campaign: string;
  onChange: () => void;
  onError: (msg: string) => void;
}) {
  const [subject, setSubject] = useState(lead.subject ?? "");
  const [body, setBody] = useState(lead.body ?? "");
  const [busy, setBusy] = useState(false);
  const editable = lead.status === "drafted" || lead.status === "approved";
  const dirty = subject !== (lead.subject ?? "") || body !== (lead.body ?? "");
  const words = body.trim() ? body.trim().split(/\s+/).length : 0;

  async function act(patch: Record<string, string>) {
    setBusy(true);
    try {
      await patchLead(lead.id, patch);
      onChange();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="rounded-xl border border-black/10 bg-white p-5 dark:border-white/10 dark:bg-white/[0.03]">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-medium">
            {lead.full_name}
            {lead.title && <span className="font-normal opacity-60"> · {lead.title}</span>}
          </h2>
          <p className="text-sm opacity-70">
            {lead.company ?? lead.domain ?? "Unknown company"}
            {lead.email && <> · {lead.email}</>}
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="opacity-50">{campaign}</span>
          <span className={`rounded-full px-2 py-0.5 ${STATUS_STYLE[lead.status] ?? "bg-black/5 dark:bg-white/10"}`}>
            {lead.status.replace("_", " ")}
          </span>
        </div>
      </div>

      {lead.research && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer opacity-60">Company research</summary>
          <p className="mt-2 leading-relaxed opacity-80">{lead.research}</p>
        </details>
      )}
      {lead.error && <p className="mt-3 text-sm text-red-700 dark:text-red-300">{lead.error}</p>}

      {(lead.subject || lead.body) && (
        <div className="mt-4 space-y-2">
          <input
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            disabled={!editable || busy}
            className="w-full rounded-md border border-black/10 bg-transparent px-3 py-2 text-sm font-medium dark:border-white/15"
            aria-label="Subject"
          />
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            disabled={!editable || busy}
            rows={Math.min(26, Math.max(8, body.split("\n").length + 2))}
            className="w-full rounded-md border border-black/10 bg-transparent px-3 py-2 text-sm leading-relaxed dark:border-white/15"
            aria-label="Email body"
          />
          <p className={`text-xs ${words > 160 ? "text-amber-700 dark:text-amber-300" : "opacity-50"}`}>
            {words} words {words > 160 && "· long; aim for 80–130"}
          </p>
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-2 text-sm">
        {lead.status === "drafted" && (
          <>
            <button
              disabled={busy}
              onClick={() => act({ subject, body, status: "approved" })}
              className="rounded-md bg-foreground px-3 py-1.5 text-background disabled:opacity-40"
            >
              {dirty ? "Save, approve & send" : "Approve & send"}
            </button>
            {dirty && (
              <button disabled={busy} onClick={() => act({ subject, body })} className="rounded-md border border-black/15 px-3 py-1.5 dark:border-white/20">
                Save
              </button>
            )}
            <button disabled={busy} onClick={() => act({ status: "skipped" })} className="rounded-md px-3 py-1.5 opacity-60 hover:opacity-100">
              Skip
            </button>
          </>
        )}
        {lead.status === "approved" && (
          <button disabled={busy} onClick={() => act({ subject, body, status: "drafted" })} className="rounded-md border border-black/15 px-3 py-1.5 dark:border-white/20">
            Cancel send
          </button>
        )}
        {lead.status === "sent" && (
          <>
            {lead.gmail_thread_id && (
              <a
                href={`https://mail.google.com/mail/#all/${lead.gmail_thread_id}`}
                target="_blank"
                rel="noreferrer"
                className="rounded-md border border-black/15 px-3 py-1.5 dark:border-white/20"
              >
                Open in Gmail
              </a>
            )}
            <button disabled={busy} onClick={() => act({ status: "replied" })} className="rounded-md px-3 py-1.5 opacity-60 hover:opacity-100">
              Mark replied
            </button>
          </>
        )}
        {!["do_not_contact", "sending"].includes(lead.status) && (
          <button
            disabled={busy}
            onClick={() => act({ status: "do_not_contact" })}
            className="ml-auto rounded-md px-3 py-1.5 text-red-700 opacity-60 hover:opacity-100 dark:text-red-300"
          >
            Do not contact
          </button>
        )}
      </div>
      {lead.sent_at && <p className="mt-3 text-xs opacity-50">Sent {new Date(lead.sent_at).toLocaleString()}</p>}
    </article>
  );
}
