"use client";
// Review: one draft at a time. Keys: A approve, S skip, E edit, R ask for a rewrite.
import { useEffect, useRef, useState } from "react";
import { MarkedText } from "@/components/notebook";
import { Dialog, Evidence, SendNow, useDetail } from "./parts";
import { leadItem, nameOf, plural, type DeskProps } from "./types";

type Edit = { id: string; seen: string; subject: string; body: string };

export function Review({ state, act, say, ask, sending, current, setCurrent }: DeskProps & { current: string | null; setCurrent: (id: string | null) => void }) {
  const drafts = state.leads.filter((l) => l.status === "drafted");
  const lead = drafts.find((l) => l.id === current) ?? drafts[0] ?? null;
  const card = state.problems.find((p) => p.id === lead?.problem_id);
  const detail = useDetail(lead);
  const [editing, setEditing] = useState<Edit | null>(null);
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const edit = editing && editing.id === lead?.id ? editing : null;

  // Runs an action on this draft, then opens the next one.
  async function next(run: () => Promise<boolean>) {
    if (busy || !lead) return;
    setBusy(true);
    const i = drafts.indexOf(lead);
    const after = drafts[i + 1] ?? drafts[i - 1];
    if (await run()) setCurrent(after?.id ?? null);
    setBusy(false);
  }
  const run = {
    approve: () => lead && next(() => act({ do: "approve", items: [{ id: lead.id, seen: lead.updated_at }] })),
    skip: () => lead && next(() => act({ do: "skip", ids: [lead.id] })),
    edit: () => lead && setEditing({ id: lead.id, seen: lead.updated_at, subject: lead.subject ?? "", body: lead.body ?? "" }),
    rewrite: () => lead && ask("Rewrite this email: ", [lead.id]),
  };
  const keys = useRef(run);
  const canKey = Boolean(lead) && !edit && !all;
  useEffect(() => {
    keys.current = run;
  });
  useEffect(() => {
    if (!canKey) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      // A held key must not approve a whole list.
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || t.closest("input,textarea,select,dialog,[contenteditable]") || document.querySelector("dialog[open]")) return;
      const name = ({ a: "approve", s: "skip", e: "edit", r: "rewrite" } as const)[e.key.toLowerCase() as "a"];
      if (!name) return;
      e.preventDefault();
      void keys.current[name]();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [canKey]);

  if (!lead) {
    return (
      <>
        <div className="bar"><h1>Review</h1></div>
        <div className="empty">
          <h2>No drafts wait for you</h2>
          <p>Ask the chat to write some more emails.</p>
          <button onClick={() => say("Write emails for the leads that have an email address and no draft.")}>Write emails for the new leads</button>
        </div>
      </>
    );
  }
  const words = (edit?.body ?? lead.body ?? "").trim().split(/\s+/).length;
  const changed = edit && Date.parse(edit.seen) !== Date.parse(lead.updated_at);
  return (
    <>
      <div className="bar">
        <h1>Review</h1>
        <span>{plural(drafts.length, "draft")} left</span>
        <span className="gap" />
        <SendNow items={edit ? [] : drafts.map(leadItem)} label={`Send all ${drafts.length} now`} state={state} act={act} sending={sending} />
        <button onClick={() => setAll(true)} disabled={Boolean(edit)}>Approve all {drafts.length}</button>
      </div>
      <div className="rev">
        <ol>
          {drafts.map((l) => (
            <li key={l.id}>
              <button className={l === lead ? "on" : ""} aria-current={l === lead ? "true" : undefined} onClick={() => setCurrent(l.id)}>
                <b>{nameOf(l)}</b>
                <span>{state.problems.find((p) => p.id === l.problem_id)?.task ?? l.location ?? ""}</span>
              </button>
            </li>
          ))}
        </ol>
        <article>
          <p className="to">To {lead.full_name || nameOf(lead)}, {lead.email ?? "no email yet"}</p>
          {lead.error && <p className="note">{lead.error}</p>}
          {changed && <p className="note" role="alert">Claude changed this email while you typed. Your text is still here. Copy it if you want to keep it, then press Cancel to see the new version.</p>}
          {edit ? (
            <>
              <label>Subject<input value={edit.subject} maxLength={120} onChange={(e) => setEditing({ ...edit, subject: e.target.value })} /></label>
              <label>Email<textarea autoFocus rows={14} value={edit.body} maxLength={3000} onChange={(e) => setEditing({ ...edit, body: e.target.value })} /></label>
            </>
          ) : (
            <>
              <h2>{lead.subject}</h2>
              <div className="mail"><MarkedText text={lead.body ?? ""} quotes={detail?.problems.find((p) => p.id === lead.problem_id)?.evidence ?? []} /></div>
            </>
          )}
          <p className="dim">{words} words</p>
          <div className="acts">
            {edit ? (
              <>
                <button className="go" disabled={busy || Boolean(changed)} onClick={() => void act({ do: "save_email", id: edit.id, seen: edit.seen, subject: edit.subject, body: edit.body }).then((ok) => ok && setEditing(null))}>Save</button>
                <button onClick={() => setEditing(null)}>Cancel</button>
              </>
            ) : (
              <>
                <SendNow className="go" items={[leadItem(lead)]} label="Send now" state={state} act={act} sending={sending || busy} />
                <button disabled={busy} onClick={run.approve} title="It goes out in office hours">Approve for later <kbd>A</kbd></button>
                <button disabled={busy} onClick={run.edit}>Edit <kbd>E</kbd></button>
                <button disabled={busy} onClick={run.skip}>Skip <kbd>S</kbd></button>
                <button disabled={busy} onClick={run.rewrite}>Ask for a rewrite <kbd>R</kbd></button>
              </>
            )}
          </div>
        </article>
        <div className="why">
          <h3>Why this lead</h3>
          <p>{card?.task ?? "No problem card."}</p>
          {card && <><h3>Their own words</h3><Evidence detail={detail} problemId={lead.problem_id} /></>}
          <h3>Checks</h3>
          {!detail ? <p className="dim">Checking</p> : detail.checks.length ? <ul className="bad">{detail.checks.map((c) => <li key={c}>{c}</li>)}</ul> : <ul className="good"><li>The address looks valid</li><li>The opt-out and link rules pass</li><li>Not on your do-not-contact list</li></ul>}
          {card && <button disabled={busy} onClick={() => void next(() => act({ do: "wrong_problem", id: lead.id }))}>Wrong problem</button>}
        </div>
      </div>
      {all && (
        <Dialog title={`Approve ${plural(drafts.length, "email")}?`} ok="Approve all" onClose={() => setAll(false)} onOk={() => void act({ do: "approve", items: drafts.map((l) => ({ id: l.id, seen: l.updated_at })) })}>
          <p>They go out from your Gmail in office hours, at most {state.dailyCap} a day. You can cancel each one in the calendar before it leaves.</p>
        </Dialog>
      )}
    </>
  );
}
