"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Stage } from "@/lib/stages";
import type { Detail, Lead } from "./types";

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
