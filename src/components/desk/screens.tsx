"use client";
// The smaller screens: Calendar, Deals, Follow-ups, Templates, Results.
import { useState } from "react";
import { DEALS, maybeSent, movesFor, stageOf, type Stage } from "@/lib/stages";
import { fillTemplate } from "@/lib/template";
import { Dialog, Pill, SendNow } from "./parts";
import { followupItem, nameOf, plural, waitingItems, type DeskProps, type Followup, type Lead, type PlanItem, type Step, type Template } from "./types";

const dayName = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" });

export function Calendar({ state, act, open, sending, pause }: DeskProps & { pause: (paused: boolean) => void }) {
  const leads = new Map(state.leads.map((l) => [l.id, l]));
  const days = state.planDays;
  const later = state.plan.filter((p) => !days.includes(p.day));
  const waiting = waitingItems(state);
  const item = (p: PlanItem) => {
    const lead = leads.get(p.lead_id);
    if (!lead) return null;
    const name = nameOf(lead);
    const i = days.indexOf(p.day);
    const followup = state.followups.find((f) => f.id === p.id);
    const cancel = () => (p.kind === "lead" ? act({ do: "stage", id: p.id, to: "Drafted" }) : followup && act({ do: "followup", id: p.id, seen: followup.updated_at, to: "drafted" }));
    return (
      <div className="ev" key={p.id}>
        <button onClick={() => open(p.lead_id)}>
          <time dateTime={p.at}>{i < 0 ? dayName(p.day) : `from ${new Date(p.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`}</time>
          <b>{name}</b>
          <span>{p.kind === "followup" ? "Follow-up" : lead.full_name}</span>
        </button>
        <div className="row">
          {p.kind === "lead" && i >= 0 && (
            <>
              <button disabled={i === 0} aria-label={`Move ${name} one day earlier`} onClick={() => void act({ do: "move", id: p.id, day: days[i - 1] })}>←</button>
              <button disabled={i === days.length - 1} aria-label={`Move ${name} one day later`} onClick={() => void act({ do: "move", id: p.id, day: days[i + 1] })}>→</button>
            </>
          )}
          <SendNow items={waiting.filter((w) => w.id === p.id)} label="Send now" state={state} act={act} sending={sending} />
          <button onClick={() => void cancel()}>Cancel send</button>
        </div>
      </div>
    );
  };
  return (
    <>
      <div className="bar">
        <h1>Send calendar</h1>
        <span>Office hours of the recipient, at most {state.dailyCap} a day. Times are yours.</span>
        <span className="gap" />
        {waiting.length > 0 && <SendNow className="go" items={waiting} label={`Send all ${waiting.length} now`} state={state} act={act} sending={sending} />}
        <button onClick={() => pause(!state.queue.paused)}>{state.queue.paused ? "Resume sending" : "Pause sending"}</button>
      </div>
      <div className="week">
        {days.map((d) => {
          const list = state.plan.filter((p) => p.day === d);
          return <section key={d}><h2>{dayName(d)}</h2>{list.length ? list.map(item) : <p className="none">Nothing planned</p>}</section>;
        })}
      </div>
      {later.length > 0 && <section className="later"><h2>Later</h2><div>{later.map(item)}</div></section>}
    </>
  );
}

export function Deals({ state, act, open }: DeskProps) {
  const [over, setOver] = useState<Stage | null>(null);
  const move = (l: Lead | undefined, to: Stage) => {
    if (l && stageOf(l) !== to) void act({ do: "stage", id: l.id, to });
  };
  return (
    <>
      <div className="bar"><h1>Deals</h1><span>Drag a card, or use its arrows. A move stops the follow-ups.</span></div>
      <div className="scroll">
        <div className="board">
          {DEALS.map((stage, i) => {
            const list = state.leads.filter((l) => stageOf(l) === stage);
            return (
              <section
                key={stage}
                className={over === stage ? "over" : ""}
                onDragOver={(e) => { e.preventDefault(); setOver(stage); }}
                onDragLeave={() => setOver(null)}
                onDrop={(e) => { e.preventDefault(); setOver(null); move(state.leads.find((l) => l.id === e.dataTransfer.getData("text/plain")), stage); }}
              >
                <h2><Pill stage={stage} /> {list.length}</h2>
                {list.map((l) => (
                  <div className="card" key={l.id} draggable onDragStart={(e) => e.dataTransfer.setData("text/plain", l.id)}>
                    <button onClick={() => open(l.id)}><b>{nameOf(l)}</b><span>{[l.full_name, l.location].filter(Boolean).join(", ")}</span></button>
                    <p>
                      <button disabled={!i || !movesFor(l).includes(DEALS[i - 1])} aria-label={`Move ${nameOf(l)} back`} onClick={() => move(l, DEALS[i - 1])}>←</button>
                      <button disabled={i === DEALS.length - 1} aria-label={`Move ${nameOf(l)} forward`} onClick={() => move(l, DEALS[i + 1])}>→</button>
                    </p>
                  </div>
                ))}
              </section>
            );
          })}
        </div>
      </div>
    </>
  );
}

function StepRow({ step, act }: { step: Step; act: DeskProps["act"] }) {
  const [days, setDays] = useState<string | null>(null);
  const n = Number(days);
  return (
    <li className={step.enabled ? "" : "off"}>
      <label><input type="checkbox" checked={step.enabled} onChange={(e) => void act({ do: "step", step: step.step, days: step.days, enabled: e.target.checked })} /> <b>Follow-up {step.step}</b></label>
      <label>after
        <input type="number" min={1} max={60} value={days ?? step.days} onChange={(e) => setDays(e.target.value)}
          onBlur={async () => { if (days !== null && n >= 1 && n <= 60 && n !== step.days) await act({ do: "step", step: step.step, days: Math.round(n), enabled: step.enabled }); setDays(null); }} />
        working days</label>
    </li>
  );
}

function FollowupCard({ f, lead, state, act, open, sending }: Pick<DeskProps, "state" | "act" | "open" | "sending"> & { f: Followup; lead: Lead }) {
  const [edit, setEdit] = useState<{ body: string; seen: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const maybe = f.status === "failed" && maybeSent(f);
  const locked = maybe || f.status === "approved" || f.status === "sending";
  const run = async (to: "save" | "approved" | "drafted" | "cancelled") => {
    setBusy(true);
    const ok = await act({ do: "followup", id: f.id, seen: edit?.seen ?? f.updated_at, to, ...(edit && to !== "cancelled" ? { body: edit.body } : {}) });
    if (ok) setEdit(null);
    setBusy(false);
  };
  return (
    <div className="due">
      <button className="link" onClick={() => open(lead.id)}><b>{nameOf(lead)}</b></button> <span className="dim">{lead.full_name}{f.status === "approved" ? ", approved" : ""}</span>
      {f.error && <p className="note">{f.error}</p>}
      <textarea rows={6} aria-label={`Follow-up to ${nameOf(lead)}`} disabled={locked || busy} maxLength={1500} value={edit?.body ?? f.body} onChange={(e) => setEdit({ body: e.target.value, seen: edit?.seen ?? f.updated_at })} />
      <div className="acts">
        {!edit && !maybe && <SendNow className="go" items={f.status === "sending" ? [] : [followupItem(f)]} label="Send now" state={state} act={act} sending={sending || busy} />}
        {maybe ? (
          <>
            <button disabled={busy} onClick={() => void run("cancelled")}>It is in Sent</button>
            <button disabled={busy} onClick={() => void run("drafted")}>It is not in Sent</button>
          </>
        ) : locked ? <button disabled={busy || f.status === "sending"} onClick={() => void run("drafted")}>Cancel send</button> : (
          <>
            <button disabled={busy} onClick={() => void run("approved")} title="It goes out in office hours">{edit ? "Save and approve" : "Approve for later"}</button>
            {edit && <button disabled={busy} onClick={() => void run("save")}>Save</button>}
            {edit && <button disabled={busy} onClick={() => setEdit(null)}>Discard my text</button>}
            <button disabled={busy} onClick={() => void run("cancelled")}>Drop</button>
          </>
        )}
      </div>
    </div>
  );
}

export function FollowUps({ state, act, open, say, sending, checkReplies, checking }: DeskProps & { checkReplies: () => void; checking: boolean }) {
  const leads = new Map(state.leads.map((l) => [l.id, l]));
  const written = state.followups.filter((f) => ["drafted", "approved", "sending", "failed"].includes(f.status) && leads.has(f.lead_id));
  const due = state.due.filter((d) => leads.has(d.id));
  return (
    <>
      <div className="bar">
        <h1>Follow-ups</h1>
        <span>A reply stops the sequence. You approve each email.</span>
        <span className="gap" />
        {state.gmailCanRead && <button disabled={checking} onClick={checkReplies}>{checking ? "Checking" : "Check replies"}</button>}
      </div>
      <div className="two">
        <section>
          <h2>To review</h2>
          {written.length ? written.map((f) => <FollowupCard key={f.id} f={f} lead={leads.get(f.lead_id)!} state={state} act={act} open={open} sending={sending} />) : <p className="none">No follow-ups wait for you.</p>}
        </section>
        <section>
          <h2>Due, not written yet</h2>
          {due.length ? (
            <>
              <ul className="duelist">
                {due.map((d) => <li key={d.id}><button className="link" onClick={() => open(d.id)}>{nameOf(leads.get(d.id)!)}</button> <span className="dim">follow-up {d.number}, {plural(d.days, "working day")} since the last email</span></li>)}
              </ul>
              <button className="go" onClick={() => say("Write the follow-ups that are due.")}>Ask the chat to write {due.length === 1 ? "it" : "them"}</button>
            </>
          ) : <p className="none">No follow-ups are due.</p>}
          <h2 className="mt">Sequence</h2>
          <ol className="seq">
            <li><b>First email</b><span>Day 0</span></li>
            {state.steps.map((s) => <StepRow key={s.step} step={s} act={act} />)}
          </ol>
        </section>
      </div>
    </>
  );
}

function TemplateEditor({ t, state, act, selected, saved }: { t: Template | null; state: DeskProps["state"]; act: DeskProps["act"]; selected: Set<string>; saved: (name: string) => void }) {
  const [v, setV] = useState({ name: t?.name ?? "", subject: t?.subject ?? "", body: t?.body ?? "Hi {first_name},\n\n\n\nIf this is not relevant, reply 'no' and I will not email again." });
  const [confirm, setConfirm] = useState(false);
  const usable = state.leads.filter((l) => (selected.size ? selected.has(l.id) : l.status === "drafted") && ["drafted", "ready"].includes(l.status) && l.email);
  const example = usable[0] ?? state.leads[0];
  const card = state.problems.find((p) => p.id === example?.problem_id);
  const fill = (x: string) => (example ? fillTemplate(x, { first_name: (example.full_name ?? "").split(" ")[0], company: example.company ?? "", task: card?.task ?? "", quote: card?.evidence[0]?.quote ?? "" }).text : x);
  const dirty = !t || v.name !== t.name || v.subject !== t.subject || v.body !== t.body;
  return (
    <>
      <article>
        <label>Name<input value={v.name} maxLength={80} onChange={(e) => setV({ ...v, name: e.target.value })} /></label>
        <label>Subject<input value={v.subject} maxLength={120} onChange={(e) => setV({ ...v, subject: e.target.value })} /></label>
        <label>Email<textarea rows={12} value={v.body} maxLength={3000} onChange={(e) => setV({ ...v, body: e.target.value })} /></label>
        <div className="acts">
          <button className="go" disabled={!dirty || !v.name.trim()} onClick={() => void act({ do: "template_save", id: t?.id, ...v }).then((ok) => ok && saved(v.name.trim()))}>Save</button>
          {t && <button disabled={dirty || !usable.length} onClick={() => setConfirm(true)}>Use for {selected.size ? `${usable.length} selected` : `all ${usable.length} drafts`}</button>}
          {t && <button className="quiet" onClick={() => window.confirm(`Delete the template “${t.name}”?`) && void act({ do: "template_delete", id: t.id })}>Delete</button>}
        </div>
      </article>
      <div className="why">
        <h3>Fields you can use</h3>
        <p>{"{first_name}"}<br />{"{company}"}<br />{"{task}"} the manual task<br />{"{quote}"} their own words</p>
        <h3>Preview{example ? ` for ${nameOf(example)}` : ""}</h3>
        <p><b>{fill(v.subject)}</b></p>
        <p className="mail">{fill(v.body)}</p>
      </div>
      {confirm && t && (
        <Dialog title={`Replace the text of ${plural(usable.length, "email")}?`} ok="Use the template" onClose={() => setConfirm(false)} onOk={() => void act({ do: "template_use", id: t.id, ids: usable.map((l) => l.id) })}>
          <p>The template replaces the drafts. The result still waits for your approval, and you can undo it.</p>
        </Dialog>
      )}
    </>
  );
}

export function Templates({ state, act, selected }: DeskProps & { selected: Set<string> }) {
  const [pick, setPick] = useState<string | null>(null); // an id, "new", or a name that was just saved
  const t = pick === "new" ? null : state.templates.find((x) => x.id === pick || x.name === pick) ?? state.templates[0] ?? null;
  return (
    <>
      <div className="bar"><h1>Templates</h1><span className="gap" /><button onClick={() => setPick("new")}>New template</button></div>
      <div className="rev tpl">
        <ol>
          {state.templates.map((x) => <li key={x.id}><button className={x === t ? "on" : ""} onClick={() => setPick(x.id)}><b>{x.name}</b><span>{x.subject}</span></button></li>)}
          {!t && <li><button className="on"><b>New template</b></button></li>}
        </ol>
        <TemplateEditor key={t?.id ?? "new"} t={t} state={state} act={act} selected={selected} saved={setPick} />
      </div>
    </>
  );
}

function Bars({ title, rows }: { title: string; rows: [name: string, value: number, of: number, label: string][] }) {
  return (
    <section>
      <h2>{title}</h2>
      {rows.length ? rows.map(([name, value, of, label]) => <div className="hb" key={name}><span title={name}>{name}</span><i style={{ width: `${of ? (value / of) * 55 : 0}%` }} /><b>{label}</b></div>) : <p className="none">No emails sent yet.</p>}
    </section>
  );
}

export function Results({ state }: DeskProps) {
  const st = state.stats;
  const n = (f: (l: Lead) => boolean) => state.leads.filter(f).length;
  const at = (...s: Stage[]) => n((l) => s.includes(stageOf(l)));
  const all = state.leads.length;
  const won = at("Won");
  const funnel: [string, number][] = [["Leads", all], ["Written", n((l) => Boolean(l.body))], ["Sent", n((l) => Boolean(l.sent_at))], ["Replied", n((l) => l.status === "replied")], ["Call or later", at("Call", "Proposal", "Won")], ["Won", won]];
  const rate = (rows: { group: string; sent: number; replied: number }[] = []) => rows.map((r): [string, number, number, string] => [r.group, r.replied, r.sent, `${r.replied} of ${r.sent}`]);
  return (
    <>
      <div className="bar"><h1>Results</h1></div>
      <div className="kpi">
        <div><b>{st?.total_sent ?? 0}</b>emails sent</div>
        <div><b>{st?.reply_rate ?? "-"}</b>replied</div>
        <div><b>{won}</b>{won === 1 ? "deal" : "deals"} won</div>
        <div><b>{st?.followups_sent ?? 0}</b>follow-ups sent</div>
        <div><b>{st?.sample_views ?? 0}</b>sample page views</div>
      </div>
      <div className="two">
        <Bars title="From lead to deal" rows={funnel.map(([t, v]) => [t, v, all, String(v)])} />
        <Bars title="Replies by campaign" rows={rate(st?.by_campaign)} />
        <Bars title="Replies by type of problem" rows={rate(st?.by_category)} />
        <Bars title="Replies by confidence" rows={rate(st?.by_confidence)} />
      </div>
      <p className="foot">Small numbers change a lot. Wait for about 100 sent emails before you decide.</p>
    </>
  );
}
