"use client";
// The Daily desk: menu on the left, one screen in the middle, lead details on the right, chat along the bottom.
// All parts read the same live state, so a change by Claude shows everywhere.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChatDock, type ChatHandle } from "./chat-dock";
import { LeadPanel } from "./lead-panel";
import { SendNow } from "./parts";
import { Review } from "./review";
import { Calendar, Deals, FollowUps, Results, Templates } from "./screens";
import { NO_FILTER, Sheet } from "./sheet";
import { plural, waitingItems, type DeskAction, type DeskState, type Filter } from "./types";

const VIEWS = [
  ["leads", "Leads", "M3 5h18v14H3zM3 10h18M9 5v14"],
  ["review", "Review", "M3 6h18v12H3zM3 7l9 7 9-7"],
  ["calendar", "Calendar", "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4"],
  ["deals", "Deals", "M4 4h4v16H4zM10 4h4v10h-4zM16 4h4v13h-4z"],
  ["followups", "Follow-ups", "M4 12a8 8 0 1 0 3-6M4 4v5h5"],
  ["templates", "Templates", "M6 3h9l4 4v14H6zM9 12h7M9 16h7"],
  ["results", "Results", "M4 20V10M10 20V4M16 20v-7M21 20H3"],
] as const;
type ViewKey = (typeof VIEWS)[number][0];
type Toast = { text: string; undo?: string | null; bad?: boolean };

async function post(url: string, body?: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `The server answered ${res.status}.`);
  return json;
}

export default function Desk() {
  const [state, setState] = useState<DeskState | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [live, setLive] = useState(true);
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const [view, setView] = useState<ViewKey>(() => {
    const hash = typeof window === "undefined" ? "" : window.location.hash.slice(1);
    return VIEWS.find(([k]) => k === hash)?.[0] ?? "leads";
  });
  const [openId, setOpenId] = useState<string | null>(null);
  const [picked, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  const [draft, setDraft] = useState<string | null>(null);
  const [tall, setTall] = useState(false);
  const [checking, setChecking] = useState(false);
  const [sending, setSending] = useState(false);
  const [toast, setToast] = useState<Toast | null>(() => {
    const error = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("gmail_error");
    return error ? { text: `Gmail: ${error}`, bad: true } : null;
  });
  const chat = useRef<ChatHandle>(null);
  const last = useRef({ v: "", asked: 0, shown: 0, stamps: new Map<string, string>() });

  const load = useCallback(async (force = false) => {
    const me = last.current;
    const turn = ++me.asked;
    try {
      const res = await fetch(`/api/state${force ? "" : `?v=${encodeURIComponent(me.v)}`}`, { cache: "no-store" });
      if (res.status === 401) {
        // A full page load on purpose: it clears all client state when the session ends.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.href = "/login";
        return;
      }
      const s = (await res.json()) as DeskState & { same?: true; error?: string };
      if (s.error) throw new Error(s.error);
      setLive(true);
      setProblem(null);
      // An older, slower answer must not replace a newer one.
      if (s.same || turn < me.shown) return;
      me.shown = turn;
      me.v = s.v;
      const changed = me.stamps.size ? s.leads.filter((l) => me.stamps.get(l.id) !== l.updated_at).map((l) => l.id) : [];
      me.stamps = new Map(s.leads.map((l) => [l.id, l.updated_at]));
      setState(s);
      if (changed.length) setFlash(new Set(changed));
    } catch (e) {
      setLive(false);
      setProblem(e instanceof Error ? e.message : String(e));
    }
  }, []);

  // Ask for changes every 5 seconds. The open desk also moves the send queue every 15 seconds (cron cannot reach localhost).
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let alive = true;
    const loop = async () => {
      if (!document.hidden) await load();
      if (alive) timer = setTimeout(loop, 5000);
    };
    void loop();
    const tick = () => void fetch("/api/queue/tick", { method: "POST" }).catch(() => undefined);
    tick();
    const queue = setInterval(tick, 15_000);
    const back = () => !document.hidden && void load();
    document.addEventListener("visibilitychange", back);
    return () => {
      alive = false;
      clearTimeout(timer);
      clearInterval(queue);
      document.removeEventListener("visibilitychange", back);
    };
  }, [load]);

  useEffect(() => {
    if (!flash.size) return;
    const t = setTimeout(() => setFlash(new Set()), 2500);
    return () => clearTimeout(t);
  }, [flash]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.bad ? 12_000 : 7000);
    return () => clearTimeout(t);
  }, [toast]);

  const act = useCallback(async (action: DeskAction) => {
    const send = action.do === "send_now";
    if (send) {
      setSending(true);
      setToast({ text: `Sending ${plural(action.items.length, "email")}…` });
    }
    try {
      const r = await post("/api/desk", action);
      setToast({ text: r.message, undo: r.activityId });
      await load(true);
      return true;
    } catch (e) {
      setToast({ text: e instanceof Error ? e.message : String(e), bad: true });
      void load(true);
      return false;
    } finally {
      if (send) setSending(false);
    }
  }, [load]);

  const pause = async (paused: boolean) => {
    try {
      await post("/api/sending", { paused });
      setToast({ text: paused ? "Sending is paused. Approved emails wait." : "Sending is on again." });
    } catch (e) {
      setToast({ text: e instanceof Error ? e.message : String(e), bad: true });
    }
    void load(true);
  };
  const checkReplies = async () => {
    setChecking(true);
    try {
      const r = await post("/api/replies");
      setToast({ text: r.skipped ?? `Checked ${r.checked} threads. Replies: ${r.replied.join(", ") || "none"}. Bounces: ${r.bounced.join(", ") || "none"}.` });
    } catch (e) {
      setToast({ text: e instanceof Error ? e.message : String(e), bad: true });
    }
    setChecking(false);
    void load(true);
  };
  const go = (v: ViewKey) => {
    setView(v);
    if (v !== "leads") setOpenId(null);
    window.history.replaceState(null, "", `#${v}`);
  };
  const open = useCallback((id: string | null) => setOpenId(id), []);
  const say = useCallback((text: string, ids?: string[]) => chat.current?.say(text, ids), []);
  const ask = useCallback((text: string, ids?: string[]) => chat.current?.ask(text, ids), []);
  // A lead that is gone cannot stay ticked.
  const selected = useMemo(() => new Set((state?.leads ?? []).filter((l) => picked.has(l.id)).map((l) => l.id)), [state, picked]);

  if (!state) {
    return (
      <main className="desk-wait">
        {problem ? (
          <>
            <h1>The desk could not load</h1>
            <p>{problem}</p>
            <p>Check the setup steps in README.md. This page tries again every 5 seconds.</p>
          </>
        ) : <p>Loading your leads…</p>}
      </main>
    );
  }

  const lead = view === "review" ? null : state.leads.find((l) => l.id === openId) ?? null;
  const badge: Partial<Record<ViewKey, number>> = {
    leads: state.leads.length,
    review: state.leads.filter((l) => l.status === "drafted").length,
    calendar: state.plan.length,
    followups: state.followups.filter((f) => f.status === "drafted").length + state.due.length,
  };
  const props = { state, act, open, say, ask, sending };
  const waiting = waitingItems(state);
  const opens = state.queue.windowOpensAt ? new Date(state.queue.windowOpensAt).toLocaleString([], { weekday: "long", hour: "2-digit", minute: "2-digit" }) : null;
  return (
    <div className={`desk ${lead ? "has-lead" : ""} ${tall ? "tall" : ""}`}>
      <nav aria-label="Main">
        <b className="logo">Outreach</b>
        {VIEWS.map(([k, title, path]) => (
          <button key={k} className={view === k ? "on" : ""} aria-current={view === k ? "page" : undefined} onClick={() => go(k)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={path} /></svg>
            <span>{title}</span>
            {!!badge[k] && <em>{badge[k]}</em>}
          </button>
        ))}
        <div className="side">
          <p><b>{state.sentToday}</b> of {state.dailyCap} sent today</p>
          <p title={state.gmail ?? ""}>{state.gmail && !state.gmailExpired ? <>Sends from<br />{state.gmail}</> : "Gmail is not connected"}</p>
          {state.gmail && !state.gmailExpired && <a href="/api/auth/login">Connect again</a>}
          <form method="post" action="/api/auth/logout"><button className="quiet">Sign out</button></form>
        </div>
      </nav>
      <main>
        {!state.deskReady && <p className="note top">One setup step is left. Run supabase/migrations/005_daily_desk.sql in the Supabase SQL Editor. Until then, tags, notes, deals after a reply, templates, saved views, the activity list and undo do not work.</p>}
        {(!state.gmail || state.gmailExpired) && <p className="note top">{state.gmailExpired ? "Google ended the Gmail connection. Approved emails wait." : "Connect Gmail to send approved emails."} <a className="go" href="/api/auth/login">Connect Gmail</a></p>}
        {state.queue.paused && <p className="note top">Sending is stopped. {state.queue.paused} <button onClick={() => void pause(false)}>Resume sending</button></p>}
        {waiting.length > 0 && state.queue.outsideWindow > 0 && state.gmail && !state.gmailExpired && !state.queue.paused && view !== "calendar" && (
          <div className="note top">{plural(waiting.length, "approved email")} not sent yet. {waiting.length === 1 ? "It waits" : "They wait"} for office hours{opens ? ` (${opens})` : ""}. <SendNow className="go" items={waiting} label={waiting.length === 1 ? "Send it now" : `Send all ${waiting.length} now`} state={state} act={act} sending={sending} /></div>
        )}
        {view === "leads" && <Sheet {...props} openId={openId} flash={flash} selected={selected} setSelected={setSelected} filter={filter} setFilter={setFilter} live={live} />}
        {view === "review" && <Review {...props} current={draft} setCurrent={setDraft} />}
        {view === "calendar" && <Calendar {...props} pause={(p) => void pause(p)} />}
        {view === "deals" && <Deals {...props} />}
        {view === "followups" && <FollowUps {...props} checkReplies={() => void checkReplies()} checking={checking} />}
        {view === "templates" && <Templates {...props} selected={selected} />}
        {view === "results" && <Results {...props} />}
      </main>
      {lead && <aside aria-label={`Details of ${lead.company ?? lead.full_name}`}><LeadPanel key={lead.id} {...props} lead={lead} review={(id) => { setDraft(id); go("review"); }} /></aside>}
      <ChatDock ref={chat} act={act} log={state.activity} selected={selected} clearSelected={() => setSelected(new Set())} onChange={() => void load()} tall={tall} setTall={setTall} />
      <div className={`toast ${toast ? "on" : ""} ${toast?.bad ? "bad" : ""}`} role="status">
        {toast && <>{toast.text}{toast.undo && <button onClick={() => void act({ do: "undo", id: toast.undo! })}>Undo</button>}<button aria-label="Close the message" onClick={() => setToast(null)}>✕</button></>}
      </div>
    </div>
  );
}
