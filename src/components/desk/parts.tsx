"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Stage } from "@/lib/stages";
import { plural, type DeskProps, type Detail, type Lead, type SendItem } from "./types";

export const Pill = ({ stage }: { stage: Stage }) => <span className={`pill s-${stage.replace(/ /g, "-")}`}>{stage}</span>;

export function Dialog({ title, children, ok, onOk, onClose }: { title: string; children?: ReactNode; ok: string; onOk: () => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="dlg-title">
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          onOk();
          onClose();
        }}
      >
        <h2 id="dlg-title">{title}</h2>
        {children}
        <menu>
          <button type="submit" className="go">{ok}</button>
          <button type="button" onClick={onClose}>Cancel</button>
        </menu>
      </form>
    </dialog>
  );
}

// Sends emails at once, also at night and on a weekend. It asks first, because a sent email cannot come back.
export function SendNow({ items, label, state, act, sending, className = "", onSent }: Pick<DeskProps, "state" | "act" | "sending"> & { items: SendItem[]; label: string; className?: string; onSent?: () => void }) {
  const [asked, setAsked] = useState<SendItem[] | null>(null);
  const left = Math.max(0, state.dailyCap - state.sentToday);
  return (
    <>
      <button className={className} disabled={sending || !items.length} onClick={() => setAsked(items)}>{sending ? "Sending…" : label}</button>
      {asked && (
        <Dialog title={`Send ${plural(asked.length, "email")} now?`} ok="Send now" onClose={() => setAsked(null)} onOk={() => void act({ do: "send_now", items: asked }).then((ok) => ok && onSent?.())}>
          <p>{asked.length === 1 ? "It goes" : "They go"} out from {state.gmail ?? "your Gmail"} at once, at any time of the day. You cannot undo this.</p>
          {asked.length > left && <p className="note">You can send {left} more today. The limit is {state.dailyCap} a day, so the rest stay where they are.</p>}
        </Dialog>
      )}
    </>
  );
}

// Loads the evidence, the checks and the history of one lead. It loads again when the lead changes.
export function useDetail(lead: Lead | null, stamp = ""): Detail | null {
  const [detail, setDetail] = useState<Detail | null>(null);
  const id = lead?.id;
  const updated = lead?.updated_at;
  useEffect(() => {
    if (!id) return;
    let alive = true;
    void fetch(`/api/leads/${id}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: Detail | null) => alive && d && setDetail(d))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [id, updated, stamp]);
  return detail?.lead.id === id ? detail : null;
}

export function Evidence({ detail, problemId }: { detail: Detail | null; problemId: string | null }) {
  const chosen = detail?.problems.find((p) => p.id === problemId);
  if (!chosen) return null;
  return (
    <>
      {chosen.evidence.map((e, i) => {
        const src = detail!.sources.find((s) => s.ref === e.source_id);
        return (
          <blockquote key={i}>
            “{e.quote.replace(/\*\*|__/g, "")}”
            {src?.url && (
              <a href={src.url} target="_blank" rel="noreferrer">
                {src.title || "Open the page"}
              </a>
            )}
          </blockquote>
        );
      })}
      <p className="dim">{chosen.confidence} confidence</p>
    </>
  );
}
