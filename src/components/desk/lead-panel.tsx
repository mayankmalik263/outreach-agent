"use client";
// Everything about one lead: evidence, email, notes and history.
import { useState } from "react";
import { maybeSent, stageOf } from "@/lib/stages";
import { Evidence, Pill, SendNow, useDetail } from "./parts";
import { leadItem, nameOf, type Detail, type DeskProps, type Lead } from "./types";

function Field({ label, value, rows, onSave }: { label: string; value: string; rows?: number; onSave: (v: string) => Promise<boolean> }) {
  const [text, setText] = useState<string | null>(null);
  const props = {
    value: text ?? value,
    onChange: (e: { target: { value: string } }) => setText(e.target.value),
    // When the save fails, your text stays in the box.
    onBlur: async () => {
      if (text === null) return;
      if (text.trim() === value.trim() || (await onSave(text))) setText(null);
    },
  };
  return <label>{label}{rows ? <textarea rows={rows} placeholder="Write a note" {...props} /> : <input {...props} />}</label>;
}

function history(d: Detail): { at: string; text: string }[] {
  const l = d.lead;
  const out = [{ at: l.created_at, text: `Added${l.source ? ` (${l.source})` : ""}` }];
  if (l.scanned_at) out.push({ at: l.scanned_at, text: "Website checked" });
  if (l.sent_at) out.push({ at: l.sent_at, text: "First email sent" });
  if (l.replied_at && l.status !== "sent") out.push({ at: l.replied_at, text: "Replied" });
  for (const f of d.followups) if (f.sent_at) out.push({ at: f.sent_at, text: "Follow-up sent" });
  for (const s of d.samples) if (s.last_viewed_at) out.push({ at: s.last_viewed_at, text: `Sample page opened (${s.views} in total)` });
  for (const a of d.activity) out.push({ at: a.created_at, text: `${a.who === "claude" ? "Claude" : "You"}: ${a.label}${a.undone_at ? " (undone)" : ""}` });
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

export function LeadPanel({ lead, state, act, open, say, sending, review }: DeskProps & { lead: Lead; review: (id: string) => void }) {
  const detail = useDetail(lead, state.activity[0]?.id);
  const card = state.problems.find((p) => p.id === lead.problem_id);
  const save = (field: "company" | "my_notes") => (value: string) => act({ do: "edit", id: lead.id, field, value });
  return (
    <>
      <div className="lh">
        <div>
          <h2>{nameOf(lead)}</h2>
          <p>{[lead.full_name, lead.title, lead.location].filter(Boolean).join(", ")}</p>
        </div>
        <button onClick={() => open(null)} aria-label="Close the lead details">✕</button>
      </div>
      <div className="lb">
        <p className="links">
          <Pill stage={stageOf(lead)} />
          {lead.domain && <a href={`https://${lead.domain}`} target="_blank" rel="noreferrer">{lead.domain}</a>}
          {lead.gmail_thread_id && <a href={`https://mail.google.com/mail/#all/${lead.gmail_thread_id}`} target="_blank" rel="noreferrer">Open in Gmail</a>}
        </p>
        {lead.error && <p className="note">{lead.error}</p>}
        {lead.status === "failed" && maybeSent(lead) && (
          <div className="acts">
            <button onClick={() => void act({ do: "stage", id: lead.id, to: "Contacted" })}>It is in Sent</button>
            <button onClick={() => void act({ do: "stage", id: lead.id, to: "Drafted" })}>It is not in Sent</button>
          </div>
        )}
        <h3>Manual task</h3>
        <p>{card?.task ?? "Not checked yet"}</p>
        <Evidence detail={detail} problemId={lead.problem_id} />
        <h3>Email</h3>
        <p>{lead.email ?? "No email yet"}</p>
        {lead.status === "drafted" && <button className="go" onClick={() => review(lead.id)}>Review this draft</button>}
        {lead.status === "approved" && <SendNow className="go" items={[leadItem(lead)]} label="Send now" state={state} act={act} sending={sending} />}
        {["new", "no_email"].includes(lead.status) && <button onClick={() => say("Find the email address of this lead.", [lead.id])}>Find the address</button>}
        {lead.status === "ready" && <button onClick={() => say("Check this business and write an email to it.", [lead.id])}>Write an email</button>}
        <h3>Your notes</h3>
        <Field key={`n-${lead.id}`} label="" rows={3} value={lead.my_notes ?? ""} onSave={save("my_notes")} />
        <Field key={`c-${lead.id}`} label="Company name" value={lead.company ?? ""} onSave={save("company")} />
        {detail?.samples.map((s) => <p key={s.slug}>Sample: <a href={`/s/${s.slug}`} target="_blank" rel="noreferrer">{s.title}</a></p>)}
        {lead.body && <><h3>{lead.sent_at ? "Email that was sent" : "Email text"}</h3><p><b>{lead.subject}</b></p><p className="mail">{lead.body}</p></>}
        {detail?.followups.filter((f) => f.status !== "cancelled").map((f) => <div key={f.id}><h3>Follow-up, {f.status}</h3><p className="mail">{f.body}</p></div>)}
        <h3>History</h3>
        <ol className="hist">{detail ? history(detail).map((h, i) => <li key={i}>{h.text}<time dateTime={h.at}>{new Date(h.at).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</time></li>) : <li>Loading</li>}</ol>
      </div>
    </>
  );
}
