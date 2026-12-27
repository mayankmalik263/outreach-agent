"use client";
// The lead sheet: search, filters, saved views, edit in place, bulk actions, import and export.
import { memo, useCallback, useMemo, useRef, useState, type Dispatch, type KeyboardEvent, type SetStateAction } from "react";
import { parseCsv, toCsv, toImportRows } from "@/lib/csv";
import { movesFor, STAGES, stageOf, type Stage } from "@/lib/stages";
import { Dialog, SendNow } from "./parts";
import { leadItem, nameOf, plural, type Card, type DeskProps, type Filter, type Lead } from "./types";

const COLS = [
  ["company", "Company"], ["stage", "Stage"], ["person", "Person"], ["place", "Place"], ["email", "Email"], ["task", "Manual task found"], ["tags", "Tags"], ["notes", "Notes"],
] as const;
type Col = (typeof COLS)[number][0];
type Field = "full_name" | "location" | "email" | "tags" | "my_notes";
const GROUPS: [string, Stage[]][] = [
  ["To review", ["Drafted"]],
  ["Not sent, needs a fix", ["Failed"]],
  ["Ready to send", ["Approved"]],
  ["In conversation", ["Contacted", "Replied", "Call", "Proposal"]],
  ["New", ["Found"]],
  ["Closed", ["Won", "Lost", "Skipped", "Do not contact"]],
];
export const NO_FILTER: Filter = { q: "", stage: "", campaign: "", tag: "" };

const valueOf = (l: Lead, c: Col, card?: Card): string =>
  ({ company: nameOf(l), stage: stageOf(l), person: l.full_name ?? "", place: l.location ?? "", email: l.email ?? "", task: card?.task ?? "", tags: (l.tags ?? []).join(", "), notes: l.my_notes ?? "" })[c];

function Cell({ value, label, placeholder, col, onSave }: { value: string; label: string; placeholder?: string; col: string; onSave: (v: string) => Promise<boolean> }) {
  // Your text stays in the cell while you type, also when Claude changes this lead.
  const [text, setText] = useState<string | null>(null);
  const [bad, setBad] = useState(false); // not saved: the text stays, so you can correct it
  const cancel = useRef(false);
  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    const el = e.currentTarget;
    if (e.key === "Escape") {
      cancel.current = true;
      el.blur();
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      let tr = el.closest("tr")?.nextElementSibling;
      while (tr && !tr.querySelector(`[data-col="${col}"]`)) tr = tr.nextElementSibling;
      const next = tr?.querySelector<HTMLInputElement>(`[data-col="${col}"]`);
      if (next) next.focus();
      else el.blur();
    }
  }
  return (
    <input
      className="cell"
      data-col={col}
      value={text ?? value}
      title={value}
      aria-label={label}
      placeholder={placeholder}
      aria-invalid={bad}
      onFocus={() => setText((t) => t ?? value)}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={onKey}
      onBlur={async () => {
        const changed = !cancel.current && text !== null && text.trim() !== value.trim();
        cancel.current = false;
        const saved = !changed || (await onSave(text));
        setBad(!saved);
        if (saved) setText(null);
      }}
    />
  );
}

type RowProps = { lead: Lead; card?: Card; selected: boolean; isOpen: boolean; flash: boolean; onSelect: (id: string, on: boolean) => void; act: DeskProps["act"]; open: DeskProps["open"] };
const Row = memo(function Row({ lead, card, selected, isOpen, flash, onSelect, act, open }: RowProps) {
  const name = nameOf(lead);
  const stage = stageOf(lead);
  const moves = movesFor(lead);
  const cell = (field: Field, col: Col, label: string, placeholder?: string) => (
    <td>
      <Cell col={col} value={valueOf(lead, col, card)} label={`${label} of ${name}`} placeholder={placeholder} onSave={(value) => act({ do: "edit", id: lead.id, field, value })} />
    </td>
  );
  return (
    <tr className={`${isOpen ? "open" : ""} ${flash ? "flash" : ""}`}>
      <td>
        <input type="checkbox" checked={selected} onChange={(e) => onSelect(lead.id, e.target.checked)} aria-label={`Select ${name}`} />
      </td>
      <td className="co">
        <button onClick={() => open(lead.id)} title={lead.error ?? name}>{name}</button>
      </td>
      <td>
        <select
          className={`pill s-${stage.replace(/ /g, "-")}`}
          value={stage}
          disabled={!moves.length}
          aria-label={`Stage of ${name}`}
          onChange={(e) => {
            const to = e.target.value as Stage;
            if (to === "Do not contact" && !window.confirm(`Never contact ${name} again? The app then blocks the whole company.`)) return;
            void act({ do: "stage", id: lead.id, to });
          }}
        >
          {STAGES.filter((s) => s === stage || moves.includes(s)).map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </td>
      {cell("full_name", "person", "Person", "No name")}
      {cell("location", "place", "Place")}
      {cell("email", "email", "Email", lead.status === "no_email" ? "None found" : "No email yet")}
      <td className="task" title={card?.task}>
        {card ? card.task : <span className="dim">{lead.status === "failed" || lead.status === "skipped" ? lead.error ?? "Not checked" : "Not checked yet"}</span>}
      </td>
      {cell("tags", "tags", "Tags")}
      {cell("my_notes", "notes", "Notes", "Add a note")}
    </tr>
  );
}, (a, b) => a.lead.updated_at === b.lead.updated_at && a.card?.id === b.card?.id && a.selected === b.selected && a.isOpen === b.isOpen && a.flash === b.flash);

export function Sheet({
  state, act, open, ask, sending, openId, flash, selected, setSelected, filter, setFilter, live,
}: DeskProps & { openId: string | null; flash: Set<string>; selected: Set<string>; setSelected: Dispatch<SetStateAction<Set<string>>>; filter: Filter; setFilter: (f: Filter) => void; live: boolean }) {
  const [sort, setSort] = useState<[Col, 1 | -1] | null>(null);
  const [dialog, setDialog] = useState<"import" | "tag" | "campaign" | "view" | "remove" | "approve" | null>(null);
  const [text, setText] = useState("");
  const [campaign, setCampaign] = useState("");
  const cards = useMemo(() => new Map(state.problems.map((p) => [p.id, p])), [state.problems]);
  const tags = useMemo(() => [...new Set(state.leads.flatMap((l) => l.tags ?? []))].sort(), [state.leads]);
  const cardOf = (l: Lead) => (l.problem_id ? cards.get(l.problem_id) : undefined);
  const campaignName = (id: string) => state.campaigns.find((c) => c.id === id)?.name ?? "";

  const rows = useMemo(() => {
    const q = filter.q.trim().toLowerCase();
    const card = (l: Lead) => (l.problem_id ? cards.get(l.problem_id) : undefined);
    const out = state.leads.filter(
      (l) =>
        (!filter.stage || stageOf(l) === filter.stage) &&
        (!filter.campaign || l.campaign_id === filter.campaign) &&
        (!filter.tag || (l.tags ?? []).includes(filter.tag)) &&
        (!q || [...COLS.map(([c]) => valueOf(l, c, card(l))), l.domain, l.title].some((v) => v?.toLowerCase().includes(q))),
    );
    if (!sort) return out;
    const [col, dir] = sort;
    const key = (l: Lead) => (col === "stage" ? String(STAGES.indexOf(stageOf(l))).padStart(2, "0") : valueOf(l, col, card(l)));
    return out.sort((a, b) => (key(a) === "" ? 1 : key(b) === "" ? -1 : dir * key(a).localeCompare(key(b))));
  }, [state.leads, cards, filter, sort]);

  const ids = [...selected];
  const chosen = state.leads.filter((l) => selected.has(l.id));
  const drafts = chosen.filter((l) => l.status === "drafted");
  const sendable = chosen.filter((l) => ["drafted", "approved"].includes(l.status));
  const isView = (f: Filter) => (Object.keys(NO_FILTER) as (keyof Filter)[]).every((k) => (f[k] ?? "") === filter[k]);
  const clear = () => setSelected(new Set());
  // Rows are memoised, so this must work from the newest selection, not from the one of an old render.
  const select = useCallback((id: string, on: boolean) => setSelected((old) => {
    const next = new Set(old);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  }), [setSelected]);
  const show = (d: NonNullable<typeof dialog>) => {
    setText(d === "view" ? filter.q || filter.stage || filter.tag : "");
    setCampaign(filter.campaign || state.campaigns.find((c) => c.name === "ai-automation")?.id || state.campaigns[0]?.id || "");
    setDialog(d);
  };

  function exportCsv() {
    const list = chosen.length ? chosen : rows;
    const csv = toCsv([
      ["Company", "Stage", "Person", "Title", "Place", "Email", "Website", "Manual task found", "Tags", "Notes", "Campaign", "Sent on"],
      ...list.map((l) => [l.company ?? "", stageOf(l), l.full_name ?? "", l.title ?? "", l.location ?? "", l.email ?? "", l.domain ?? "", cardOf(l)?.task ?? "", (l.tags ?? []).join("; "), l.my_notes ?? "", campaignName(l.campaign_id), l.sent_at?.slice(0, 10) ?? ""]),
    ]);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = `leads-${new Date().toLocaleDateString("en-CA")}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const row = (l: Lead) => <Row key={l.id} lead={l} card={cardOf(l)} selected={selected.has(l.id)} isOpen={openId === l.id} flash={flash.has(l.id)} onSelect={select} act={act} open={open} />;
  const importRows = dialog === "import" ? toImportRows(parseCsv(text)) : [];
  const campaignSelect = (
    <label>
      Campaign
      <select value={campaign} onChange={(e) => setCampaign(e.target.value)}>
        {state.campaigns.map((c) => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </select>
    </label>
  );

  return (
    <>
      <div className="bar">
        <h1>Leads</h1>
        <input type="search" placeholder={`Search ${plural(state.leads.length, "lead")}`} value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} aria-label="Search leads" />
        <select value={filter.stage} onChange={(e) => setFilter({ ...filter, stage: e.target.value })} aria-label="Filter by stage">
          <option value="">All stages</option>
          {STAGES.map((s) => <option key={s}>{s}</option>)}
        </select>
        <select value={filter.campaign} onChange={(e) => setFilter({ ...filter, campaign: e.target.value })} aria-label="Filter by campaign">
          <option value="">All campaigns</option>
          {state.campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        {tags.length > 0 && (
          <select value={filter.tag} onChange={(e) => setFilter({ ...filter, tag: e.target.value })} aria-label="Filter by tag">
            <option value="">All tags</option>
            {tags.map((t) => <option key={t}>{t}</option>)}
          </select>
        )}
        <span className="gap" />
        <button onClick={() => show("import")}>Import</button>
        <button onClick={exportCsv} disabled={!rows.length}>Export</button>
      </div>
      <div className="views">
        <button className={isView(NO_FILTER) ? "on" : ""} onClick={() => setFilter(NO_FILTER)}>All leads</button>
        {state.views.map((v) => (
          <span key={v.id} className="view">
            <button className={isView(v.filter) ? "on" : ""} onClick={() => setFilter({ ...NO_FILTER, ...v.filter })}>{v.name}</button>
            {isView(v.filter) && <button className="quiet" aria-label={`Delete the view ${v.name}`} onClick={() => void act({ do: "view_delete", id: v.id }).then((ok) => ok && setFilter(NO_FILTER))}>✕</button>}
          </span>
        ))}
        {!isView(NO_FILTER) && !state.views.some((v) => isView(v.filter)) && <button className="quiet" onClick={() => show("view")}>Save this view</button>}
        <span className="gap" />
        {state.removedCount > 0 && <button className="quiet" onClick={() => void act({ do: "restore" })}>Put back {state.removedCount} removed</button>}
        <span className={`live ${live ? "" : "off"}`}>{live ? "Live" : "No connection"}. {rows.length} shown</span>
      </div>
      {ids.length > 0 && (
        <div className="bulk">
          <b>{ids.length} selected</b>
          <SendNow className="go" items={sendable.map(leadItem)} label={`Send ${sendable.length || ""} now`.replace("  ", " ")} state={state} act={act} sending={sending} onSent={clear} />
          <button disabled={!drafts.length} onClick={() => show("approve")}>Approve {drafts.length || ""}</button>
          <button onClick={() => ask("", ids)}>Ask the chat about them</button>
          <button onClick={() => show("tag")}>Add tag</button>
          <button onClick={() => show("campaign")}>Change campaign</button>
          <button onClick={() => void act({ do: "skip", ids }).then((ok) => ok && clear())}>Skip</button>
          <button onClick={() => show("remove")}>Remove</button>
          <button className="quiet" onClick={clear}>Clear</button>
        </div>
      )}
      <div className="scroll sheet">
        <table>
          <thead>
            <tr>
              <th>
                <input type="checkbox" aria-label="Select all shown" checked={rows.length > 0 && rows.every((l) => selected.has(l.id))} onChange={(e) => setSelected(e.target.checked ? new Set(rows.map((l) => l.id)) : new Set())} />
              </th>
              {COLS.map(([c, t]) => (
                <th key={c} className={`c-${c}`} aria-sort={sort?.[0] === c ? (sort[1] > 0 ? "ascending" : "descending") : undefined}>
                  <button onClick={() => setSort(sort?.[0] === c ? (sort[1] > 0 ? [c, -1] : null) : [c, 1])}>
                    {t}{sort?.[0] === c ? (sort[1] > 0 ? " ↑" : " ↓") : ""}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!rows.length && (
              <tr>
                <td colSpan={9} className="none">
                  {state.leads.length ? <>No lead matches. <button onClick={() => setFilter(NO_FILTER)}>Clear filters</button></> : "No leads yet. Ask the chat to find some, or import a file."}
                </td>
              </tr>
            )}
            {sort ? rows.map(row) : GROUPS.map(([title, stages]) => {
              const list = rows.filter((l) => stages.includes(stageOf(l)));
              return list.length ? [<tr key={title} className="grp"><td colSpan={9}>{title} <b>{list.length}</b></td></tr>, ...list.map(row)] : null;
            })}
          </tbody>
        </table>
      </div>

      {dialog === "approve" && (
        <Dialog title={`Approve ${plural(drafts.length, "email")}?`} ok="Approve" onClose={() => setDialog(null)} onOk={() => void act({ do: "approve", items: drafts.map((l) => ({ id: l.id, seen: l.updated_at })) }).then((ok) => ok && clear())}>
          <p>They go out from your Gmail in office hours, at most {state.dailyCap} a day. You can cancel each one in the calendar before it leaves.</p>
        </Dialog>
      )}
      {dialog === "remove" && (
        <Dialog title={`Remove ${plural(ids.length, "lead")}?`} ok="Remove" onClose={() => setDialog(null)} onOk={() => void act({ do: "remove", ids }).then((ok) => ok && clear())}>
          <p>Their unsent emails are cancelled. Leads with a sent email stay. You can put them back later.</p>
        </Dialog>
      )}
      {dialog === "tag" && (
        <Dialog title={`Add a tag to ${plural(ids.length, "lead")}`} ok="Add" onClose={() => setDialog(null)} onOk={() => void act({ do: "tag", ids, tag: text })}>
          <label>Tag<input required autoFocus maxLength={40} value={text} onChange={(e) => setText(e.target.value)} list="tags" /></label>
          <datalist id="tags">{tags.map((t) => <option key={t} value={t} />)}</datalist>
        </Dialog>
      )}
      {dialog === "campaign" && (
        <Dialog title={`Move ${plural(ids.length, "lead")} to another campaign`} ok="Move" onClose={() => setDialog(null)} onOk={() => void act({ do: "campaign", ids, campaign_id: campaign })}>
          {campaignSelect}
        </Dialog>
      )}
      {dialog === "view" && (
        <Dialog title="Save this view" ok="Save" onClose={() => setDialog(null)} onOk={() => void act({ do: "view_save", name: text, filter })}>
          <label>Name<input required autoFocus maxLength={60} value={text} onChange={(e) => setText(e.target.value)} /></label>
        </Dialog>
      )}
      {dialog === "import" && (
        <Dialog title="Import leads" ok={importRows.length ? `Import ${plural(importRows.length, "lead")}` : "Import"} onClose={() => setDialog(null)} onOk={() => importRows.length && void act({ do: "import", campaign_id: campaign, rows: importRows.slice(0, 500) })}>
          <p>Choose a CSV file, or copy the cells in Excel and paste them here. Use the columns Company, Person, Place, Email, Website, Tags and Notes. To use an .xlsx file, save it as CSV first.</p>
          <label>CSV file<input type="file" accept=".csv,.tsv,.txt,text/csv" onChange={(e) => void e.target.files?.[0]?.text().then(setText)} /></label>
          <label>Or paste the rows<textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} /></label>
          {campaignSelect}
          <p className="dim">{text.trim() ? `${plural(importRows.length, "lead")} found in this text.${importRows.length > 500 ? " Only the first 500 are imported." : ""}` : "Leads that are already in the sheet are left out."}</p>
        </Dialog>
      )}
    </>
  );
}
