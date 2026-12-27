"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { btn, btnDanger, btnPrimary, btnQuiet, chipBase, CONFIDENCE, evidenceSpans, Icon, MarkedText, SourceTag, TopBar, STATUS, type Quote } from "@/components/notebook";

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
  replied_at?: string | null;
  error: string | null;
  note?: string | null;
  problem_id?: string | null;
  scanned_at?: string | null;
  updated_at: string;
};

type ProblemSummary = {
  id: string;
  task: string;
  confidence: "high" | "medium" | "low";
  category: string | null;
  est_time_cost: string | null;
  fix: string;
  sample: string | null;
};

type Followup = {
  id: string;
  lead_id: string;
  body: string;
  status: string;
  sent_at: string | null;
  error: string | null;
  updated_at: string;
};

type SampleRow = { lead_id: string; slug: string; title: string; views: number; last_viewed_at: string | null };

type StatRow = { group: string; sent: number; replied: number; rate: string };
type Stats = {
  total_sent: number;
  total_replied: number;
  reply_rate: string;
  followups_sent: number;
  sample_views: number;
  by_campaign: StatRow[];
  by_category: StatRow[];
  by_confidence: StatRow[];
};

type State = {
  leads: Lead[];
  campaigns: { id: string; name: string }[];
  problems: ProblemSummary[];
  followups: Followup[];
  samples: SampleRow[];
  stats: Stats | null;
  gmail: string | null;
  gmailCanRead: boolean;
  gmailExpired: boolean;
  removedCount: number;
  sentToday: number;
  dailyCap: number;
  ownerName?: string | null;
  ownerInitials?: string | null;
  queueWaiting: number;
  nextSendAt: string | null;
  outsideWindow: number;
  windowOpensAt: string | null;
  paused: string | null;
  error?: string;
};

type Detail = {
  problems: (ProblemSummary & { evidence: { source_id: string; quote: string }[]; trigger: string | null; est_volume: string | null; chosen: boolean; rejected: boolean })[];
  sources: { ref: string; kind: string; url: string | null; title: string | null; excerpt: string }[];
};

const TABS = [
  { key: "review", label: "To review", statuses: ["drafted"] },
  { key: "followups", label: "Follow-ups", statuses: [] },
  { key: "approved", label: "Approved", statuses: ["approved", "sending"] },
  { key: "sent", label: "Sent", statuses: ["sent", "replied"] },
  { key: "pipeline", label: "In progress", statuses: ["new", "ready"] },
  { key: "other", label: "Skipped / failed", statuses: ["no_email", "skipped", "failed", "do_not_contact"] },
  { key: "stats", label: "Stats", statuses: [] },
] as const;
type TabKey = (typeof TABS)[number]["key"];

async function fetchState(): Promise<State> {
  const res = await fetch("/api/state", { cache: "no-store" });
  if (res.status === 401) {
    // A full page load on purpose: it clears all client state when the session ends.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = "/login";
    return new Promise(() => {});
  }
  return res.json();
}

// While the dashboard is open, it also moves the send queue (useful on localhost, where cron cannot reach).
async function tickQueue() {
  await fetch("/api/queue/tick", { method: "POST" }).catch(() => undefined);
}

async function send(url: string, method: string, payload?: unknown) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? "Update failed");
  return json;
}

export default function Dashboard() {
  const [state, setState] = useState<State | null>(null);
  const [tab, setTab] = useState<TabKey>("review");
  const [campaign, setCampaign] = useState<string>("all");
  const [confidence, setConfidence] = useState<string>("all");
  const [checking, setChecking] = useState(false);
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

  const problemById = useMemo(() => new Map((state?.problems ?? []).map((p) => [p.id, p])), [state]);
  const leadById = useMemo(() => new Map((state?.leads ?? []).map((l) => [l.id, l])), [state]);

  const matches = useCallback(
    (l: Lead) => {
      if (campaign !== "all" && l.campaign_id !== campaign) return false;
      if (confidence === "all") return true;
      const p = l.problem_id ? problemById.get(l.problem_id) : undefined;
      return confidence === "none" ? !p : p?.confidence === confidence;
    },
    [campaign, confidence, problemById],
  );

  const openFollowups = useMemo(
    () => (state?.followups ?? []).filter((f) => ["drafted", "approved", "sending", "failed"].includes(f.status) && leadById.has(f.lead_id) && matches(leadById.get(f.lead_id)!)),
    [state, leadById, matches],
  );

  const leads = useMemo(() => {
    if (!state?.leads) return [];
    const statuses = TABS.find((t) => t.key === tab)!.statuses as readonly string[];
    return state.leads.filter((l) => statuses.includes(l.status) && matches(l));
  }, [state, tab, matches]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const t of TABS) {
      c[t.key] = (state?.leads ?? []).filter((l) => (t.statuses as readonly string[]).includes(l.status) && matches(l)).length;
    }
    c.followups = openFollowups.length;
    return c;
  }, [state, matches, openFollowups]);

  const campaignName = (id: string) => state?.campaigns.find((c) => c.id === id)?.name ?? "";

  async function runReplyCheck() {
    setChecking(true);
    try {
      const r = await send("/api/replies", "POST");
      setNotice(
        r.skipped
          ? r.skipped
          : `Checked ${r.checked} threads. Replies: ${r.replied.length ? r.replied.join(", ") : "none"}. Bounces: ${r.bounced.length ? r.bounced.join(", ") : "none"}.`,
      );
      load();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setChecking(false);
    }
  }

  async function restoreRemoved() {
    try {
      const r = await send("/api/removed", "POST");
      setNotice(`${r.restored} put back. Emails that were approved are drafts again.`);
      load();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
  }

  async function setPaused(paused: boolean) {
    try {
      await send("/api/sending", "POST", { paused });
      setNotice(paused ? "Sending is paused. Approved emails wait." : "Sending is on again.");
      load();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
  }

  if (!state) {
    return (
      <div className="mx-auto w-full max-w-[1360px] px-4 py-5 sm:px-6">
        <TopBar />
        <main className="p-8 text-sm text-muted">Loading the review…</main>
      </div>
    );
  }
  if (state.error) {
    return (
      <main className="mx-auto mt-10 max-w-2xl rounded-[26px] bg-card p-10 shadow-dune">
        <h1 className="text-xl font-semibold">Setup needed</h1>
        <p className="mt-3 text-sm">{state.error}</p>
        <p className="mt-3 text-sm text-muted">Follow the setup steps in README.md, then reload this page.</p>
      </main>
    );
  }

  const capReached = state.sentToday >= state.dailyCap;
  const today = new Date().toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
  const capShare = Math.min(100, Math.round((state.sentToday / Math.max(1, state.dailyCap)) * 100));

  return (
    <div className="mx-auto w-full max-w-[1360px] px-4 pt-5 pb-12 sm:px-6">
      <TopBar reviewCount={counts.review + counts.followups} />

      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-ink/10 px-2 pt-7 pb-5">
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="grid h-12 w-12 place-items-center rounded-full bg-lilac font-semibold">
            {state.ownerInitials ?? "Me"}
          </span>
          <h1 className="text-[40px] font-normal leading-none tracking-[-0.03em]">Hi{state.ownerName ? `, ${state.ownerName}` : ""}.</h1>
        </div>
        <p className="text-lg font-medium sm:mx-auto">Today&apos;s review · {today}</p>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
          {state.gmail && !state.gmailExpired ? (
            <>
              Sends from
              <span className="inline-flex items-center gap-1.5 rounded-full bg-card px-3 py-1.5 text-ink">
                <span aria-hidden="true" className="h-2 w-2 rounded-full bg-ok" />
                {state.gmail}
              </span>
              <a href="/api/auth/login" className={state.gmailCanRead ? btnQuiet : btnDanger} title="Opens Google once. The app can send and can see who wrote each message in a thread, never the text.">
                {state.gmailCanRead ? "Connect again" : "Connect again for the reply check"}
              </a>
            </>
          ) : (
            <>
              {state.gmailExpired && <span className="text-warn">Google ended the Gmail connection. Approved emails wait.</span>}
              <a href="/api/auth/login" className={btnPrimary}>
                {state.gmailExpired ? "Connect Gmail again" : "Connect Gmail"}
              </a>
            </>
          )}
        </div>
      </div>

      {notice && (
        <div role="status" className="mt-5 flex items-start justify-between gap-3 rounded-[20px] bg-card px-5 py-3 text-sm shadow-float">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} className="grid h-8 w-8 place-items-center rounded-full text-muted hover:bg-tint hover:text-ink" aria-label="Close the message">
            <Icon name="cross" />
          </button>
        </div>
      )}

      <div className="mt-7 grid items-start gap-7 lg:grid-cols-[300px_minmax(0,1fr)]">
        {/* Left: the day in numbers, the week, and Claude. */}
        <aside aria-label="Today" className="space-y-7 lg:sticky lg:top-5">
          <div>
            <p className="text-[112px] leading-[0.9] font-light tracking-[-0.06em]">
              {state.sentToday}
              <span className="text-faint">/{state.dailyCap}</span>
            </p>
            <p className="mt-3 text-[15px]" title="Approved emails go out one at a time, 45–90 seconds apart.">
              Sent today · {state.queueWaiting} in the queue
              {capReached && state.queueWaiting ? " · cap reached, sends tomorrow" : ""}
            </p>
            <div className="mt-3 h-3.5 overflow-hidden rounded-full bg-card" role="img" aria-label={`${capShare}% of the daily cap`}>
              <div className="hatch h-full rounded-full bg-mint" style={{ width: `${capShare}%` }} />
            </div>
            {state.outsideWindow > 0 && !state.paused && (
              <p className="mt-3 text-sm text-muted">
                {state.outsideWindow} wait{state.outsideWindow === 1 ? "s" : ""} for office hours at the recipient
                {state.windowOpensAt && ` · first from ${new Date(state.windowOpensAt).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })} your time`}
              </p>
            )}
            {state.paused ? (
              <div role="status" className="mt-3 rounded-[20px] bg-card px-4 py-3 text-sm">
                <p className="font-medium text-warn">Sending is stopped</p>
                <p className="mt-1">{state.paused}</p>
                <button onClick={() => void setPaused(false)} className={`${btn} mt-2`}>
                  Resume sending
                </button>
              </div>
            ) : (
              <button onClick={() => void setPaused(true)} className={`${btnQuiet} mt-1 -ml-3`}>
                Pause sending
              </button>
            )}
          </div>

          <section aria-labelledby="week-title" className="relative rounded-[26px] bg-sun px-5 pt-5 pb-9">
            <div className="flex items-center justify-between">
              <h2 id="week-title" className="font-semibold">
                All time
              </h2>
              <span className="rounded-full bg-lilac px-2.5 py-0.5 text-xs">{state.stats?.reply_rate ?? "–"} replies</span>
            </div>
            <dl className="mt-5 grid grid-cols-3 gap-2">
              {(
                [
                  ["Sent", state.stats?.total_sent ?? 0],
                  ["Replies", state.stats?.total_replied ?? 0],
                  ["Follow-ups", state.stats?.followups_sent ?? 0],
                ] as const
              ).map(([label, value]) => (
                <div key={label}>
                  <dd className="text-[34px] font-medium tracking-[-0.03em]">{value}</dd>
                  <dt className="text-[13px]">{label}</dt>
                </div>
              ))}
            </dl>
            <button
              onClick={() => setTab("stats")}
              aria-label="Open the stats"
              className="absolute -bottom-5 left-1/2 grid h-11 w-11 -translate-x-1/2 place-items-center rounded-full bg-card shadow-float hover:bg-tint"
            >
              <Icon name="arrow" size={18} />
            </button>
          </section>

          <section aria-labelledby="ask-title" className="rounded-[26px] bg-card/60 px-5 py-4">
            <div className="flex items-center gap-2.5">
              <span aria-hidden="true" className="grid h-8 w-8 place-items-center rounded-full bg-lilac">
                <Icon name="spark" size={15} />
              </span>
              <h2 id="ask-title" className="text-lg font-medium tracking-tight">
                Ask Claude
              </h2>
              <Link href="/chat" className="ml-auto flex min-h-11 items-center text-sm no-underline hover:underline">
                + New chat
              </Link>
            </div>
            <ul className="mt-1 text-sm">
              {QUICK.map((q) => (
                <li key={q} className="border-b border-ink/10 last:border-0">
                  <Link href={`/chat?q=${encodeURIComponent(q)}`} className="flex items-center justify-between gap-3 py-3 no-underline hover:underline">
                    {q}
                    <Icon name="play" size={11} className="shrink-0" />
                  </Link>
                </li>
              ))}
            </ul>
            <form action="/chat" method="get" className="mt-2 flex gap-2">
              <label htmlFor="ask-claude" className="sr-only">
                Message to Claude
              </label>
              <input id="ask-claude" name="q" placeholder="Ask Claude to find, scan, or draft…" className="min-h-11 min-w-0 flex-1 rounded-full bg-card px-4 text-sm" />
              <button aria-label="Open the chat with this message" className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-ink text-white hover:bg-ink/85">
                <Icon name="send" size={17} />
              </button>
            </form>
          </section>
        </aside>

        {/* Right: the lists. */}
        <main className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <nav aria-label="Lists" className="flex flex-wrap gap-1 rounded-[22px] bg-card/70 p-1">
              {TABS.map((t) => (
                <button
                  key={t.key}
                  onClick={() => setTab(t.key)}
                  aria-current={tab === t.key ? "page" : undefined}
                  className={`min-h-10 rounded-full px-3.5 text-sm ${tab === t.key ? "bg-ink font-medium text-white" : "text-muted hover:bg-tint hover:text-ink"}`}
                >
                  {t.label}
                  {t.key !== "stats" && <span className="ml-1.5 text-xs opacity-70">{counts[t.key]}</span>}
                </button>
              ))}
            </nav>
            <div className="ml-auto flex flex-wrap gap-2">
              {state.gmailCanRead && (
                <button onClick={runReplyCheck} disabled={checking} className={btn}>
                  {checking ? "Checking…" : "Check replies"}
                </button>
              )}
              <select value={confidence} onChange={(e) => setConfidence(e.target.value)} className="min-h-11 rounded-full bg-card px-3 text-sm" aria-label="Filter by problem confidence">
                <option value="all">All confidence</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
                <option value="none">No problem card</option>
              </select>
              <select value={campaign} onChange={(e) => setCampaign(e.target.value)} className="min-h-11 rounded-full bg-card px-3 text-sm" aria-label="Filter by campaign">
                <option value="all">All campaigns</option>
                {state.campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <section className="mt-5 space-y-5">
            {tab === "other" && state.removedCount > 0 && (
              <p className="px-2 text-sm text-muted">
                {state.removedCount} removed lead{state.removedCount === 1 ? " is" : "s are"} hidden.
                <button onClick={() => void restoreRemoved()} className={btnQuiet}>
                  Put them back
                </button>
              </p>
            )}
            {tab === "stats" ? (
              <StatsView stats={state.stats} />
            ) : tab === "followups" ? (
              openFollowups.length === 0 ? (
                <Empty tab={tab} />
              ) : (
                openFollowups.map((f) => <FollowupCard key={`${f.id}-${f.updated_at}`} followup={f} lead={leadById.get(f.lead_id)!} onChange={load} onError={setNotice} />)
              )
            ) : leads.length === 0 ? (
              <Empty tab={tab} />
            ) : (
              leads.map((lead) => (
                <LeadCard
                  key={`${lead.id}-${lead.updated_at}`}
                  lead={lead}
                  campaign={campaignName(lead.campaign_id)}
                  problem={lead.problem_id ? problemById.get(lead.problem_id) ?? null : null}
                  followup={(state.followups ?? []).find((f) => f.lead_id === lead.id) ?? null}
                  samples={(state.samples ?? []).filter((s) => s.lead_id === lead.id)}
                  onChange={load}
                  onError={setNotice}
                />
              ))
            )}
          </section>
        </main>
      </div>
    </div>
  );
}

// Starters for the chat. They open /chat with the text in the box; nothing runs until you press Send.
const QUICK = [
  "Find 10 boutique recruiting founders in Leeds and their emails.",
  "Scan the leads that have an email and save problem cards.",
  "Draft the follow-ups that are due.",
];

function Empty({ tab }: { tab: string }) {
  const prompts: Record<string, string> = {
    review: "Run the daily batch for boutique recruitment agencies in Leeds.",
    followups: "Draft the follow-ups that are due.",
  };
  return (
    <div className="rounded-[26px] border border-dashed border-line bg-card/70 p-8 text-sm">
      {prompts[tab] ? (
        <>
          <p className="font-semibold">{tab === "review" ? "No drafts to review." : "No follow-ups to review."}</p>
          <p className="mt-2 text-muted">Ask Claude in the notebook, for example:</p>
          <Link href={`/chat?q=${encodeURIComponent(prompts[tab])}`} className="mt-3 inline-block rounded-full bg-tint px-4 py-2.5 text-sm no-underline hover:bg-line">
            {prompts[tab]}
          </Link>
        </>
      ) : (
        <p className="text-muted">Nothing here yet.</p>
      )}
    </div>
  );
}

type FullProblem = Detail["problems"][number];

function ProblemPanel({ problem, chosen, others, sources }: { problem: ProblemSummary; chosen: FullProblem | null; others: FullProblem[]; sources: Detail["sources"] | null }) {
  const sourceByRef = new Map((sources ?? []).map((s) => [s.ref, s]));
  return (
    <div className="space-y-4 text-sm">
      <div>
        <h3 className="text-base font-semibold leading-snug">{problem.task}</h3>
        <p className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className={`${chipBase} ${CONFIDENCE[problem.confidence]}`}>{problem.confidence}</span>
          {problem.category && <span className={`${chipBase} bg-line-soft text-muted`}>{problem.category}</span>}
          {problem.est_time_cost && <span className="text-xs text-muted">≈ {problem.est_time_cost} (estimate)</span>}
        </p>
        <p className="mt-2 text-muted">
          <span className="font-medium text-ink">Fix.</span> {problem.fix}
        </p>
        {problem.sample && (
          <p className="mt-1 text-muted">
            <span className="font-medium text-ink">Sample.</span> {problem.sample}
          </p>
        )}
      </div>
      <div>
        <h3 className="font-semibold">Sources</h3>
        <p className="text-xs text-muted">The server checked each quote word for word against the saved page.</p>
        {!sources && <p className="mt-2 text-xs text-muted">Loading the evidence…</p>}
        <ol className="mt-2 space-y-3">
          {chosen?.evidence.map((e, i) => {
            const s = sourceByRef.get(e.source_id);
            return (
              <li key={i} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-2">
                <SourceTag id={e.source_id} />
                <div>
                  <p className="leading-snug">“{e.quote.replace(/\*\*|__/g, "")}”</p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-ok">
                    <Icon name="check" size={13} /> checked
                    <span className="text-muted">
                      · {s?.kind?.toLowerCase()}
                      {s?.url ? (
                        <>
                          {" · "}
                          <a href={s.url} target="_blank" rel="noreferrer" className="underline hover:text-ink">
                            {s.title || new URL(s.url).pathname}
                          </a>
                        </>
                      ) : (
                        s?.title && ` · ${s.title}`
                      )}
                    </span>
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
      {others.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted hover:text-ink">Other problem cards ({others.length})</summary>
          <ul className="mt-1 list-disc pl-5">
            {others.map((p) => (
              <li key={p.id} className={p.rejected ? "text-muted line-through" : ""}>
                [{p.confidence}] {p.task}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function LeadCard({
  lead,
  campaign,
  problem,
  followup,
  samples,
  onChange,
  onError,
}: {
  lead: Lead;
  campaign: string;
  problem: ProblemSummary | null;
  followup: Followup | null;
  samples: SampleRow[];
  onChange: () => void;
  onError: (msg: string) => void;
}) {
  const [subject, setSubject] = useState(lead.subject ?? "");
  const [body, setBody] = useState(lead.body ?? "");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);
  const dirty = subject !== (lead.subject ?? "") || body !== (lead.body ?? "");
  const words = body.trim() ? body.trim().split(/\s+/).length : 0;
  const sales = campaign === "ai-automation" || campaign === "crm-sales";
  const maxWords = sales ? 120 : 160;

  // Proof before prose: the evidence loads with the card, not behind a click.
  useEffect(() => {
    if (!problem) return;
    let alive = true;
    void fetch(`/api/leads/${lead.id}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: Detail | null) => {
        if (alive && d) setDetail(d);
      });
    return () => {
      alive = false;
    };
  }, [lead.id, problem]);

  const chosen = detail?.problems.find((p) => p.id === problem?.id) ?? null;
  const others = detail?.problems.filter((p) => p.id !== problem?.id) ?? [];
  const quotes: Quote[] = chosen?.evidence ?? [];

  async function act(patch: Record<string, string>) {
    setBusy(true);
    try {
      await send(`/api/leads/${lead.id}`, "PATCH", patch);
      onChange();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const hasDraft = Boolean(lead.subject || lead.body);

  return (
    <article className="overflow-hidden rounded-[26px] bg-card shadow-dune" aria-label={`${lead.company ?? lead.full_name}`}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line-soft px-6 py-5">
        <div className="min-w-0">
          <h2 className="text-[21px] font-medium leading-tight tracking-[-0.02em]">{lead.company ?? lead.domain ?? "Unknown company"}</h2>
          <p className="mt-0.5 text-sm text-muted">
            {lead.full_name}
            {lead.title && `, ${lead.title}`}
            {lead.domain && (
              <>
                {" · "}
                <a href={`https://${lead.domain}`} target="_blank" rel="noreferrer" className="underline hover:text-ink">
                  {lead.domain}
                </a>
              </>
            )}
            {lead.email && <> · {lead.email}</>}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-tint px-2.5 py-0.5 text-xs text-muted">{campaign}</span>
          <span className={`${chipBase} ${STATUS[lead.status] ?? "bg-line-soft text-muted"}`}>{lead.status.replace(/_/g, " ")}</span>
        </div>
      </div>

      <div className={problem ? "grid xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]" : ""}>
        <div className="px-6 py-5">
          {lead.note && <p className="mb-3 rounded-[14px] bg-mark-row px-4 py-2.5 text-sm">{lead.note}</p>}
          {lead.error && <p className="mb-3 text-sm text-warn">{lead.error}</p>}
          {!problem && lead.research && (
            <details className="mb-3 text-sm">
              <summary className="cursor-pointer text-muted hover:text-ink">Company research</summary>
              <p className="mt-2 leading-relaxed">{lead.research}</p>
            </details>
          )}

          {hasDraft &&
            (editing ? (
              <div className="space-y-2">
                <label className="block text-xs text-muted" htmlFor={`s-${lead.id}`}>
                  Subject
                </label>
                <input
                  id={`s-${lead.id}`}
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  disabled={busy}
                  className="w-full rounded-[14px] border border-line bg-inset px-4 py-2.5 text-sm font-semibold"
                />
                <label className="block text-xs text-muted" htmlFor={`b-${lead.id}`}>
                  Email
                </label>
                <textarea
                  id={`b-${lead.id}`}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  disabled={busy}
                  rows={Math.min(26, Math.max(8, body.split("\n").length + 2))}
                  className="w-full rounded-[18px] border border-line bg-inset px-4 py-3 text-[15px] leading-relaxed"
                />
              </div>
            ) : (
              <div className="rounded-[18px] bg-inset px-5 py-4">
                <p className="font-semibold">{subject}</p>
                <div className="mt-2 text-[15px] leading-relaxed">
                  <MarkedText text={body} quotes={quotes} />
                </div>
              </div>
            ))}
          {hasDraft && (
            <p className={`mt-2 font-mono text-xs ${words > maxWords ? "text-warn" : "text-muted"}`}>
              {words} words{words > maxWords && ` · long; aim for ${sales ? "60–120" : "80–130"}`}
              {!editing && evidenceSpans(body, quotes).length > 0 && " · marked text is copied from a source"}
            </p>
          )}

          {samples.length > 0 && (
            <p className="mt-3 text-xs text-muted">
              {samples.map((s) => (
                <span key={s.slug} className="mr-3 inline-flex items-center gap-1">
                  Sample:
                  <a href={`/s/${s.slug}`} target="_blank" rel="noreferrer" className="underline hover:text-ink">
                    {s.title}
                  </a>
                  · opened {s.views} time{s.views === 1 ? "" : "s"}
                  {s.last_viewed_at && `, last ${new Date(s.last_viewed_at).toLocaleString()}`}
                </span>
              ))}
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            {lead.status === "drafted" && (
              <>
                <button disabled={busy} onClick={() => act({ subject, body, status: "approved" })} className={btnPrimary}>
                  {dirty ? "Save, approve & send" : "Approve & send"}
                </button>
                {editing ? (
                  <button disabled={busy || !dirty} onClick={() => void act({ subject, body }).then(() => setEditing(false))} className={btn}>
                    Save
                  </button>
                ) : (
                  <button disabled={busy} onClick={() => setEditing(true)} className={btn}>
                    Edit
                  </button>
                )}
                {problem && (
                  <button disabled={busy} onClick={() => act({ action: "wrong_problem" })} className={btnDanger} title="Rejects this problem card and sends the lead back to Claude with a note.">
                    Wrong problem
                  </button>
                )}
                <button disabled={busy} onClick={() => act({ status: "skipped" })} className={btnQuiet}>
                  Skip
                </button>
              </>
            )}
            {lead.status === "approved" && (
              <button disabled={busy} onClick={() => act({ subject, body, status: "drafted" })} className={btn}>
                Cancel send
              </button>
            )}
            {lead.status === "sent" && (
              <>
                {lead.gmail_thread_id && (
                  <a href={`https://mail.google.com/mail/#all/${lead.gmail_thread_id}`} target="_blank" rel="noreferrer" className={btn}>
                    Open in Gmail <Icon name="external" size={14} className="ml-1.5" />
                  </a>
                )}
                <button disabled={busy} onClick={() => act({ status: "replied" })} className={btnQuiet}>
                  Mark replied
                </button>
              </>
            )}
            {!["do_not_contact", "sending"].includes(lead.status) && (
              <button disabled={busy} onClick={() => act({ status: "do_not_contact" })} className={`${btnQuiet} ml-auto text-warn hover:text-warn`}>
                Do not contact
              </button>
            )}
          </div>
          {lead.status === "drafted" && <p className="mt-2 text-xs text-muted">Approve sends it from Gmail in the recipient&apos;s office hours. Claude cannot approve or send.</p>}
          {(lead.sent_at || lead.replied_at || followup) && (
            <p className="mt-3 font-mono text-xs text-muted">
              {lead.sent_at && `sent ${new Date(lead.sent_at).toLocaleString()}`}
              {lead.replied_at && ` · replied ${new Date(lead.replied_at).toLocaleString()}`}
              {followup && ` · follow-up ${followup.status}${followup.sent_at ? ` ${new Date(followup.sent_at).toLocaleString()}` : ""}`}
            </p>
          )}
        </div>

        {problem && (
          <aside aria-label="Problem and evidence" className="border-t border-line-soft px-6 py-5 xl:border-t-0 xl:border-l">
            <ProblemPanel problem={problem} chosen={chosen} others={others} sources={detail?.sources ?? null} />
          </aside>
        )}
      </div>
    </article>
  );
}

function FollowupCard({ followup, lead, onChange, onError }: { followup: Followup; lead: Lead; onChange: () => void; onError: (msg: string) => void }) {
  const [body, setBody] = useState(followup.body);
  const [busy, setBusy] = useState(false);
  const dirty = body !== followup.body;
  const editable = followup.status === "drafted" || followup.status === "failed";
  const words = body.trim() ? body.trim().split(/\s+/).length : 0;

  async function act(patch: Record<string, string>) {
    setBusy(true);
    try {
      await send(`/api/followups/${followup.id}`, "PATCH", patch);
      onChange();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="rounded-[26px] bg-card px-6 py-5 shadow-dune">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-[19px] font-medium leading-tight tracking-[-0.02em]">Follow-up to {lead.company ?? lead.domain}</h2>
          <p className="mt-0.5 text-sm text-muted">
            {lead.full_name} · same thread as “{lead.subject}” · first email sent {lead.sent_at ? new Date(lead.sent_at).toLocaleDateString() : "?"}
          </p>
        </div>
        <span className={`${chipBase} ${STATUS[followup.status] ?? "bg-line-soft text-muted"}`}>{followup.status}</span>
      </div>
      {followup.error && <p className="mt-3 text-sm text-warn">{followup.error}</p>}
      <label className="sr-only" htmlFor={`f-${followup.id}`}>
        Follow-up email
      </label>
      <textarea
        id={`f-${followup.id}`}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        disabled={!editable || busy}
        rows={Math.max(5, body.split("\n").length + 2)}
        className="mt-3 w-full max-w-3xl rounded-[18px] border border-line bg-inset px-4 py-3 text-[15px] leading-relaxed"
      />
      <p className={`font-mono text-xs ${words > 90 ? "text-warn" : "text-muted"}`}>{words} words · aim for 30–80</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {editable && (
          <>
            <button disabled={busy} onClick={() => act({ body, status: "approved" })} className={btnPrimary}>
              {dirty ? "Save, approve & send" : "Approve & send"}
            </button>
            {dirty && (
              <button disabled={busy} onClick={() => act({ body })} className={btn}>
                Save
              </button>
            )}
          </>
        )}
        {followup.status === "approved" && (
          <button disabled={busy} onClick={() => act({ status: "drafted" })} className={btn}>
            Cancel send
          </button>
        )}
        {followup.status !== "sending" && (
          <button disabled={busy} onClick={() => act({ status: "cancelled" })} className={btnQuiet}>
            Drop follow-up
          </button>
        )}
      </div>
    </article>
  );
}

function StatTable({ title, rows }: { title: string; rows: StatRow[] }) {
  return (
    <div className="rounded-[22px] bg-card p-5 shadow-float">
      <h3 className="font-semibold">{title}</h3>
      {rows.length === 0 ? (
        <p className="mt-1 text-sm text-muted">No sent emails yet.</p>
      ) : (
        <table className="mt-2 w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="py-1 font-medium">Group</th>
              <th className="py-1 text-right font-medium">Sent</th>
              <th className="py-1 text-right font-medium">Replied</th>
              <th className="py-1 text-right font-medium">Rate</th>
            </tr>
          </thead>
          <tbody className="font-mono text-[13px]">
            {rows.map((r) => (
              <tr key={r.group} className="border-t border-line-soft">
                <td className="py-1.5 font-sans text-sm">{r.group}</td>
                <td className="py-1.5 text-right">{r.sent}</td>
                <td className="py-1.5 text-right">{r.replied}</td>
                <td className="py-1.5 text-right">{r.rate}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function StatsView({ stats }: { stats: Stats | null }) {
  if (!stats) return <p className="text-sm text-muted">Stats need migration 003. Run it in the Supabase SQL editor.</p>;
  const readings = [
    ["sent", stats.total_sent],
    ["replied", stats.total_replied],
    ["reply rate", stats.reply_rate],
    ["follow-ups sent", stats.followups_sent],
    ["sample views", stats.sample_views],
  ] as const;
  return (
    <div className="space-y-5">
      <dl className="flex flex-wrap overflow-hidden rounded-[26px] bg-card shadow-float">
        {readings.map(([label, value]) => (
          <div key={label} className="min-w-[8rem] flex-1 border-line-soft px-5 py-4 [&:not(:first-child)]:border-l">
            <dt className="text-xs text-muted">{label}</dt>
            <dd className="mt-0.5 text-3xl font-light tracking-[-0.03em]">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="grid gap-4 md:grid-cols-3">
        <StatTable title="By campaign" rows={stats.by_campaign} />
        <StatTable title="By problem category" rows={stats.by_category} />
        <StatTable title="By confidence" rows={stats.by_confidence} />
      </div>
      <p className="max-w-3xl text-xs text-muted">Replies come from the reply check and from “Mark replied”. Small numbers change a lot: wait for about 100 sent emails before you decide.</p>
    </div>
  );
}
