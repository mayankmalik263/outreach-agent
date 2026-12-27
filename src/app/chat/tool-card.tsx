"use client";
// One card per tool call in the chat: a plain view of what Claude did and what came back.
/* eslint-disable @typescript-eslint/no-explicit-any -- tool results are JSON from the MCP tools; fields are checked at use. */
import Link from "next/link";
import { useState } from "react";
import type { ChatTool } from "@/lib/chat";
import { chipBase, CONFIDENCE, Icon } from "@/components/notebook";

const LABEL: Record<string, [running: string, done: string]> = {
  get_writing_brief: ["Reading the writing brief", "Read the writing brief"],
  find_leads: ["Searching for people", "Searched for people"],
  find_businesses: ["Searching the map for businesses", "Searched the map for businesses"],
  check_sites: ["Checking the websites", "Checked the websites"],
  search_web: ["Searching the web", "Searched the web"],
  read_page: ["Reading the page", "Read the page"],
  add_leads: ["Adding leads", "Added leads"],
  find_emails: ["Finding work emails", "Looked for work emails"],
  research_company: ["Reading the company website", "Read the company website"],
  scan_business: ["Scanning the business for evidence", "Scanned the business"],
  get_evidence: ["Opening the evidence pack", "Opened the evidence pack"],
  save_problems: ["Saving problem cards", "Saved problem cards"],
  skip_lead: ["Skipping the lead", "Skipped the lead"],
  remove_leads: ["Removing old emails", "Removed old emails"],
  save_draft: ["Saving the draft", "Saved a draft"],
  list_leads: ["Loading leads", "Loaded leads"],
  list_due_followups: ["Finding due follow-ups", "Found due follow-ups"],
  save_followup: ["Saving the follow-up", "Saved a follow-up"],
  save_sample: ["Publishing the sample page", "Published a sample page"],
  check_replies: ["Checking replies in Gmail", "Checked replies"],
  get_stats: ["Loading stats", "Loaded stats"],
};

const CONF = CONFIDENCE;
const chip = `${chipBase} bg-line-soft text-muted`;

function LeadsTable({ leads }: { leads: any[] }) {
  if (!leads.length) return <p className="text-sm text-muted">No leads.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[40rem] text-left text-sm">
        <thead className="text-xs text-muted">
          <tr>
            <th className="py-1 pr-3 font-medium">Person</th>
            <th className="py-1 pr-3 font-medium">Company</th>
            <th className="py-1 pr-3 font-medium">Email</th>
            <th className="py-1 pr-3 font-medium">Status</th>
            <th className="py-1 font-medium">Problem</th>
          </tr>
        </thead>
        <tbody>
          {leads.map((l, i) => (
            <tr key={l.id ?? i} className="border-t border-line-soft align-top">
              <td className="py-1.5 pr-3">
                <div>{l.name ?? "—"}</div>
                {l.title && <div className="text-xs text-muted">{l.title}</div>}
              </td>
              <td className="py-1.5 pr-3">
                <div>{l.company ?? "—"}</div>
                {l.domain && <div className="text-xs text-muted">{l.domain}</div>}
              </td>
              <td className="py-1.5 pr-3 text-xs">{l.error ? <span className="text-warn">{String(l.error).slice(0, 80)}</span> : l.email ?? <span className="text-muted">none</span>}</td>
              <td className="py-1.5 pr-3">
                <span className={chip}>{l.status ?? "—"}</span>
              </td>
              <td className="min-w-[16rem] py-1.5 text-xs">
                {l.problem ? (
                  <>
                    <span className={`${chipBase} mr-1 ${CONF[l.problem.confidence] ?? ""}`}>{l.problem.confidence}</span>
                    {l.problem.task}
                  </>
                ) : (
                  <span className="text-muted">—</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Warnings({ list }: { list?: string[] }) {
  if (!list?.length) return null;
  return (
    <ul className="mt-2 list-disc pl-5 text-xs text-warn">
      {list.map((w) => (
        <li key={w}>{w}</li>
      ))}
    </ul>
  );
}

function Body({ tool }: { tool: ChatTool }) {
  const r: any = tool.result;
  const input: any = tool.input ?? {};
  if (typeof r === "string") {
    // Errors and long text (writing brief, evidence pack).
    return <pre className="max-h-80 overflow-auto whitespace-pre-wrap font-mono text-xs leading-relaxed text-muted">{r}</pre>;
  }
  switch (tool.name) {
    case "find_leads":
      return (
        <>
          <p className="mb-2 font-mono text-xs text-muted">
            Found {r?.found ?? 0}, new {r?.new_leads ?? 0}
          </p>
          <LeadsTable leads={r?.leads ?? []} />
        </>
      );
    case "list_leads":
      return (
        <>
          <p className="mb-2 font-mono text-xs text-muted">
            Sent today {r?.sent_today ?? 0}/{r?.daily_cap ?? "?"} · queue {r?.queue_waiting ?? 0}
          </p>
          <LeadsTable leads={r?.leads ?? []} />
        </>
      );
    case "find_businesses":
      return (
        <>
          <p className="mb-2 font-mono text-xs text-muted">
            Found {r?.found ?? 0} · already known {r?.already_known ?? 0} · {r?.source}
          </p>
          <ul className="space-y-1.5 text-sm">
            {(r?.businesses ?? []).map((b: any, i: number) => (
              <li key={`${b.name}-${i}`}>
                {b.name}
                <span className="ml-2 text-xs text-muted">{[b.domain ?? "no website on the map", b.phone, b.address].filter(Boolean).join(" · ")}</span>
              </li>
            ))}
          </ul>
        </>
      );
    case "check_sites":
      return (
        <ul className="space-y-3 text-sm">
          {(Array.isArray(r) ? r : []).map((s: any) => (
            <li key={s.domain}>
              <p className="font-medium">{s.domain}</p>
              {s.loaded ? (
                <ul className="list-disc pl-5 text-xs text-muted">
                  {[...s.signals, ...(s.emails.length ? [`Emails on the page: ${s.emails.join(", ")}`] : [])].map((x: string) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-warn">{s.error ?? "The website did not load."}</p>
              )}
            </li>
          ))}
        </ul>
      );
    case "search_web":
      return (
        <ul className="space-y-2 text-sm">
          {(Array.isArray(r) ? r : []).map((h: any) => (
            <li key={h.url}>
              <a href={h.url} target="_blank" rel="noreferrer" className="font-medium underline">
                {h.title || h.url}
              </a>
              <span className="ml-2 font-mono text-xs text-muted">{h.domain}{h.own_site ? "" : " · not the business's own site"}</span>
              <p className="line-clamp-2 text-xs text-muted">{h.excerpt}</p>
            </li>
          ))}
        </ul>
      );
    case "add_leads":
      return (
        <>
          <p className="mb-2 font-mono text-xs text-muted">New leads {r?.new_leads ?? 0}</p>
          <LeadsTable leads={r?.leads ?? []} />
          {r?.rejected?.length > 0 && (
            <ul className="mt-2 list-disc pl-5 text-xs text-muted">
              {r.rejected.map((x: any) => (
                <li key={x.name}>
                  {x.name}: {x.reason}
                </li>
              ))}
            </ul>
          )}
        </>
      );
    case "find_emails":
    case "research_company":
      return <LeadsTable leads={Array.isArray(r) ? r : r ? [r] : []} />;
    case "save_problems":
      return (
        <p className="text-sm">
          {r?.saved} card(s). Chosen:{" "}
          <span className={`${chipBase} ${CONF[r?.chosen?.confidence] ?? ""}`}>{r?.chosen?.confidence}</span> {r?.chosen?.task}
        </p>
      );
    case "save_draft":
      return (
        <div className="text-sm">
          <p className="font-medium">{input.subject}</p>
          <pre className="mt-2 whitespace-pre-wrap font-sans text-sm leading-relaxed">{input.body}</pre>
          <p className="mt-2 font-mono text-xs text-muted">{r?.words} words{r?.problem ? ` · about: ${r.problem}` : ""}</p>
          <Warnings list={r?.warnings} />
          <Link href="/" className="mt-2 inline-block text-sm font-medium underline">
            Review and approve in the dashboard
          </Link>
        </div>
      );
    case "save_followup":
      return (
        <div className="text-sm">
          <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed">{input.body}</pre>
          <Warnings list={r?.warnings} />
          <Link href="/" className="mt-2 inline-block text-sm font-medium underline">
            Review in the Follow-ups tab
          </Link>
        </div>
      );
    case "save_sample":
      return (
        <p className="text-sm">
          <a href={r?.url} target="_blank" rel="noreferrer" className="underline">
            {r?.url}
          </a>
          {r?.note && <span className="block text-xs text-muted">{r.note}</span>}
        </p>
      );
    case "remove_leads":
      return (
        <p className="text-sm">
          Removed {r?.removed ?? 0} leads ({r?.approved_cancelled ?? 0} were approved) and {r?.followups_cancelled ?? 0} follow-ups. Sent emails stay. To undo it, open Skipped / failed in Review.
        </p>
      );
    case "skip_lead":
      return <p className="text-sm text-muted">Reason: {input.reason}</p>;
    case "check_replies":
      return (
        <p className="text-sm">
          {r?.skipped ?? `Checked ${r?.checked ?? 0} threads. Replies: ${r?.replied?.join(", ") || "none"}. Bounces: ${r?.bounced?.join(", ") || "none"}.`}
        </p>
      );
    case "get_stats":
      return (
        <p className="text-sm">
          Sent {r?.total_sent} · replied {r?.total_replied} ({r?.reply_rate}) · follow-ups {r?.followups_sent} · sample views {r?.sample_views}
        </p>
      );
    case "list_due_followups":
      return (
        <ul className="text-sm">
          {(Array.isArray(r) ? r : (r?.leads ?? [])).map((l: any) => (
            <li key={l.id}>
              {l.name} · {l.company} · {l.working_days_since_sent} working days
            </li>
          ))}
        </ul>
      );
    default:
      return <pre className="max-h-80 overflow-auto whitespace-pre-wrap font-mono text-xs text-muted">{JSON.stringify(r, null, 2)}</pre>;
  }
}

// Short line under the title: what the tool was asked to do.
function inputLine(tool: ChatTool): string | null {
  const i: any = tool.input ?? {};
  if (tool.name === "find_leads") return `“${i.prompt}” · limit ${i.limit ?? 10}`;
  if (tool.name === "find_businesses") return `${i.kind} · ${i.place}`;
  if (tool.name === "check_sites") return `${i.domains?.length ?? 0} website(s)`;
  if (tool.name === "search_web") return `“${i.query}” · limit ${i.limit ?? 10}`;
  if (tool.name === "read_page") return i.url ?? null;
  if (tool.name === "find_emails") return `${i.lead_ids?.length ?? 0} lead(s)`;
  if (tool.name === "scan_business") return `jobs ${i.jobs ?? 3}${i.reviews ? " · reviews" : ""}`;
  if (tool.name === "list_leads") return [i.campaign, i.status].filter(Boolean).join(" · ") || null;
  if (tool.name === "get_writing_brief") return i.campaign ?? null;
  return null;
}

// Cards that are useful at a glance start open. Long text (brief, evidence) starts closed.
const OPEN_BY_DEFAULT = new Set(["find_leads", "find_businesses", "check_sites", "search_web", "add_leads", "find_emails", "list_leads", "save_problems", "save_draft", "save_followup", "save_sample", "check_replies", "get_stats", "list_due_followups", "skip_lead", "remove_leads"]);

export function ToolCard({ tool, step }: { tool: ChatTool; step: number }) {
  const running = tool.ok === undefined;
  const [open, setOpen] = useState<boolean | null>(null);
  const isOpen = open ?? (!running && (tool.ok === false || OPEN_BY_DEFAULT.has(tool.name)));
  const [runLabel, doneLabel] = LABEL[tool.name] ?? [`Running ${tool.name}`, tool.name];
  const line = inputLine(tool);
  return (
    <li className="border-t border-line-soft first:border-t-0">
      <button
        type="button"
        onClick={() => !running && setOpen(!isOpen)}
        className="flex min-h-10 w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-paper"
        aria-expanded={isOpen}
      >
        <span className="w-5 shrink-0 font-mono text-xs text-muted">{String(step).padStart(2, "0")}</span>
        {running ? (
          <span aria-hidden="true" className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-info" />
        ) : (
          <Icon name={tool.ok ? "check" : "cross"} size={14} className={`shrink-0 ${tool.ok ? "text-ok" : "text-warn"}`} />
        )}
        <span className="font-medium">{running ? `${runLabel}…` : tool.ok ? doneLabel : `${doneLabel}: failed`}</span>
        {line && <span className="min-w-0 truncate font-mono text-xs text-muted">{line}</span>}
        {!running && <span className="ml-auto shrink-0 text-xs text-muted">{isOpen ? "Hide" : "Show"}</span>}
      </button>
      {isOpen && !running && (
        <div className="border-t border-line-soft bg-card px-3 py-3 sm:pl-11">
          <Body tool={tool} />
        </div>
      )}
    </li>
  );
}
