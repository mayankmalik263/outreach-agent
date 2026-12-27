"use client";
// Shared parts: chips, icons, and the draft view that marks checked evidence.
import type { ReactNode } from "react";

export const chipBase = "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium leading-5";

export const CONFIDENCE: Record<string, string> = {
  high: "bg-mint text-ink",
  medium: "bg-lilac text-ink",
  low: "bg-peach text-ink",
};

const PATHS = { check: "m5 12 5 5 9-10", cross: "M6 6l12 12M18 6 6 18" };

export function Icon({ name, size = 16, className = "" }: { name: keyof typeof PATHS; size?: number; className?: string }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d={PATHS[name]} />
    </svg>
  );
}

// --- Evidence marks in a draft ---------------------------------------------------------------

export type Quote = { source_id: string; quote: string };
type Span = { start: number; end: number; source: string };

const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’@.-]*/gu;
const norm = (w: string) => w.toLowerCase().replace(/[’]/g, "'").replace(/[.\-']+$/g, "");

// Finds runs of 4 or more words (or a quoted phrase of 2 or more) that the draft copies from an evidence quote.
// Only real overlaps are marked: the marks show what the owner can check, not decoration.
export function evidenceSpans(text: string, quotes: Quote[]): Span[] {
  const words = [...text.matchAll(WORD)].map((m) => ({ w: norm(m[0]), start: m.index!, end: m.index! + m[0].length }));
  const spans: Span[] = [];
  for (const q of quotes) {
    const qw = [...q.quote.matchAll(WORD)].map((m) => norm(m[0]));
    if (qw.length < 2) continue;
    const qs = ` ${qw.join(" ")} `;
    let i = 0;
    while (i < words.length) {
      let len = 0;
      while (i + len < words.length && qs.includes(` ${words.slice(i, i + len + 1).map((x) => x.w).join(" ")} `)) len++;
      const start = words[i].start;
      const end = len ? words[i + len - 1].end : start;
      const quoted = len >= 2 && /["“]/.test(text[start - 1] ?? "") && /["”]/.test(text[end] ?? "");
      const meaningful = words.slice(i, i + len).some((x) => x.w.length >= 4);
      if ((len >= 4 || quoted) && meaningful) {
        spans.push({ start, end, source: q.source_id });
        i += len;
      } else i++;
    }
  }
  spans.sort((a, b) => a.start - b.start);
  return spans.filter((s, k) => k === 0 || s.start >= spans[k - 1].end);
}

export function MarkedText({ text, quotes }: { text: string; quotes: Quote[] }) {
  const spans = evidenceSpans(text, quotes);
  const out: ReactNode[] = [];
  let at = 0;
  spans.forEach((s, k) => {
    if (s.start > at) out.push(text.slice(at, s.start));
    out.push(
      <mark key={k} title={`Copied from source ${s.source}`}>
        {text.slice(s.start, s.end)}
      </mark>,
      <sup key={`${k}s`} className="ml-0.5 font-mono text-[10px] font-semibold">
        {s.source}
      </sup>,
    );
    at = s.end;
  });
  if (at < text.length) out.push(text.slice(at));
  return <div className="whitespace-pre-wrap">{out}</div>;
}
