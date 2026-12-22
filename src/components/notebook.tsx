"use client";
// Shared parts of the Dune Desk design: the top bar, pill buttons, chips, icons,
// source tags, and the draft view that marks checked evidence.
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

export const btnPrimary =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-ink px-5 text-sm font-medium text-white transition-colors hover:bg-ink/85 disabled:opacity-40";
export const btn =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-tint px-4 text-sm text-ink transition-colors hover:bg-line disabled:opacity-40";
export const btnQuiet =
  "inline-flex min-h-11 items-center justify-center rounded-full px-3 text-sm text-muted underline-offset-4 hover:text-ink hover:underline disabled:opacity-40";
export const btnDanger =
  "inline-flex min-h-11 items-center justify-center rounded-full bg-tint px-4 text-sm text-warn transition-colors hover:bg-peach disabled:opacity-40";
export const chipBase = "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium leading-5";

export const CONFIDENCE: Record<string, string> = {
  high: "bg-mint text-ink",
  medium: "bg-lilac text-ink",
  low: "bg-peach text-ink",
};

export const STATUS: Record<string, string> = {
  drafted: "bg-sun text-ink",
  approved: "bg-lilac text-ink",
  sending: "bg-lilac text-ink",
  sent: "bg-mint text-ink",
  replied: "bg-ink text-white",
  failed: "bg-peach text-warn",
  cancelled: "bg-tint text-muted",
};

type IconName = "notebook" | "review" | "logout" | "check" | "cross" | "external" | "wave" | "send" | "play" | "arrow" | "spark";
const PATHS: Record<IconName, ReactNode> = {
  notebook: (
    <>
      <path d="M5 3h12a2 2 0 0 1 2 2v16H7a2 2 0 0 1-2-2z" />
      <path d="M9 8h6M9 12h6" />
    </>
  ),
  review: (
    <>
      <path d="M4 6h16v12H4z" />
      <path d="m4 7 8 6 8-6" />
    </>
  ),
  logout: (
    <>
      <path d="M14 4h5v16h-5" />
      <path d="M10 8l-4 4 4 4M6 12h10" />
    </>
  ),
  check: <path d="m5 12 5 5 9-10" />,
  cross: <path d="M6 6l12 12M18 6 6 18" />,
  external: (
    <>
      <path d="M14 4h6v6M20 4l-9 9" />
      <path d="M18 14v6H4V6h6" />
    </>
  ),
  wave: (
    <>
      <path d="M4 12c3-6 6-6 8 0s5 6 8 0" />
      <path d="M4 18c3-6 6-6 8 0" />
    </>
  ),
  send: (
    <>
      <path d="M22 2 11 13" />
      <path d="M22 2 15 22l-4-9-9-4z" />
    </>
  ),
  play: <path d="M7 4v16l13-8z" fill="currentColor" stroke="none" />,
  arrow: <path d="M7 17 17 7M9 7h8v8" />,
  spark: <path d="M12 3v18M3 12h18M6 6l12 12M18 6 6 18" />,
};

export function Icon({ name, size = 16, className = "" }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" className={className}>
      {PATHS[name]}
    </svg>
  );
}

export function SourceTag({ id }: { id: string }) {
  return <span className="inline-flex h-5 min-w-8 items-center justify-center rounded-full bg-ink px-2 text-[11px] font-semibold text-white">{id}</span>;
}

// The white bar at the top of every signed-in page.
export function TopBar({ reviewCount }: { reviewCount?: number }) {
  const path = usePathname();
  const items = [
    { href: "/", label: "Review", active: path === "/", badge: reviewCount },
    { href: "/chat", label: "Chat", active: path.startsWith("/chat") },
  ];
  return (
    <header className="flex flex-wrap items-center gap-3 rounded-[22px] bg-card py-2 pr-2 pl-5 shadow-float">
      <Link href="/" className="flex items-center gap-2 text-lg font-semibold tracking-tight no-underline">
        <Icon name="wave" size={22} />
        Outreach
      </Link>
      <nav aria-label="Main" className="mx-auto flex gap-1 text-sm">
        {items.map((it) => (
          <Link
            key={it.href}
            href={it.href}
            aria-current={it.active ? "page" : undefined}
            className={`flex min-h-11 items-center gap-2 rounded-full px-4 ${it.active ? "bg-ink font-medium text-white" : "text-muted hover:bg-tint hover:text-ink"}`}
          >
            {it.label}
            {!!it.badge && (
              <span className="grid h-5 min-w-5 place-items-center rounded-full bg-sun px-1.5 text-[11px] font-semibold text-ink" aria-label={`${it.badge} waiting`}>
                {it.badge}
              </span>
            )}
          </Link>
        ))}
      </nav>
      <form method="post" action="/api/auth/logout">
        <button aria-label="Sign out" title="Sign out" className="grid h-11 w-11 place-items-center rounded-full bg-ink text-white hover:bg-ink/85">
          <Icon name="logout" size={18} />
        </button>
      </form>
    </header>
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
