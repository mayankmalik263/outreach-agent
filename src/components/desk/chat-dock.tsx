"use client";
// The chat along the bottom of the desk. Mayank writes; Claude (Claude Code on this computer) uses the outreach tools.
// Each change shows in the sheet at once, and the Activity tab can undo it. Claude can not approve or send.
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { ToolCard } from "@/components/desk/tool-card";
import { Markdown } from "@/components/markdown";
import type { ChatEvent, ChatMessage, ChatPart, ChatThread, ChatTool } from "@/lib/chat";
import { plural, type DeskProps, type LogRow } from "./types";

export type ChatHandle = { say: (text: string, ids?: string[]) => void; ask: (text: string, ids?: string[]) => void };
type Available = { ok: true } | { ok: false; reason: string };
// A message on screen: saved, or the one that is streaming now.
type View = { id: string; role: "user" | "assistant"; parts: ChatPart[]; tools: Record<string, ChatTool>; meta?: ChatMessage["meta"]; live?: boolean; about?: number };

function toView(m: ChatMessage): View {
  const tools: Record<string, ChatTool> = {};
  for (const t of m.tools ?? []) tools[t.id] = t;
  let parts: ChatPart[] = m.meta?.parts ?? [];
  if (!parts.length) {
    // Older rows without an order: tools first, then the text.
    parts = [...(m.tools ?? []).map((t) => ({ type: "tool" as const, id: t.id })), ...(m.content ? [{ type: "text" as const, text: m.content }] : [])];
  }
  return { id: m.id, role: m.role, parts, tools, meta: m.meta };
}

function Meta({ meta }: { meta?: ChatMessage["meta"] }) {
  if (!meta) return null;
  const bits = [
    meta.duration_ms ? `${Math.round(meta.duration_ms / 1000)} s` : null,
    meta.turns ? `${meta.turns} steps` : null,
    meta.stopped ? "stopped" : null,
  ].filter(Boolean);
  return (
    <>
      {meta.error && <p className="mt-2 rounded-[14px] bg-peach px-4 py-2.5 text-sm text-warn">{meta.error}</p>}
      {meta.counts && <p className="mt-2 text-xs font-semibold">Counted by the app: {meta.counts.review} in Review, {meta.counts.approved} approved and not sent, {meta.counts.sentToday} of {meta.counts.cap} sent today</p>}
      {bits.length > 0 && <p className="mt-2 text-xs text-muted">{bits.join(" · ")}</p>}
    </>
  );
}

// Groups tool calls that come one after another into one numbered method list.
function blocks(m: View): Array<{ kind: "text"; text: string } | { kind: "tools"; ids: string[] }> {
  const out: Array<{ kind: "text"; text: string } | { kind: "tools"; ids: string[] }> = [];
  for (const p of m.parts) {
    if (p.type === "text") {
      const last = out[out.length - 1];
      if (last?.kind === "text") last.text += p.text;
      else out.push({ kind: "text", text: p.text });
    } else if (m.tools[p.id]) {
      const last = out[out.length - 1];
      if (last?.kind === "tools") last.ids.push(p.id);
      else out.push({ kind: "tools", ids: [p.id] });
    }
  }
  return out;
}

function Message({ m }: { m: View }) {
  if (m.role === "user") {
    return (
      <div className="me">
        {m.parts.map((p) => (p.type === "text" ? p.text : "")).join("")}
        {!!m.about && <span className="about">About {plural(m.about, "selected lead")}</span>}
      </div>
    );
  }
  let step = 0;
  return (
    <div className="them">
      {blocks(m).map((b, i) =>
        b.kind === "text" ? (
          <div key={i} className="chat-md"><Markdown source={b.text} /></div>
        ) : (
          <ol key={i} aria-label="Steps Claude took" className="tc">
            {b.ids.map((id) => <ToolCard key={id} tool={m.tools[id]} step={++step} />)}
          </ol>
        ),
      )}
      {m.live && <p className="work">Claude is working…</p>}
      <Meta meta={m.meta} />
    </div>
  );
}

const time = (iso: string) => {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString([], { day: "numeric", month: "short" });
};
const WHO = { you: "You", claude: "Claude", app: "App" };

export function ChatDock({ ref, act, log, selected, clearSelected, onChange, tall, setTall }: {
  ref: Ref<ChatHandle>; act: DeskProps["act"]; log: LogRow[]; selected: Set<string>; clearSelected: () => void; onChange: () => void; tall: boolean; setTall: (v: boolean) => void;
}) {
  const [tab, setTab] = useState<"chat" | "log">("chat");
  const [available, setAvailable] = useState<Available | null>(null);
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<View[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [only, setOnly] = useState<string[] | null>(null); // one draft from Review, in place of the ticked leads
  const abortRef = useRef<AbortController | null>(null);
  const opened = useRef(0); // a slow answer for an older click must not replace the chat on the screen
  const feedRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const about = only ?? [...selected];

  const loadThreads = useCallback(async () => {
    const res = await fetch("/api/chat", { cache: "no-store" }).catch(() => null);
    if (!res?.ok) return;
    const json = await res.json();
    setAvailable(json.available);
    setThreads(json.threads ?? []);
    setLoadError(json.error ?? null);
  }, []);

  useEffect(() => {
    // Load the chat list once when the desk opens.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadThreads();
  }, [loadThreads]);

  useEffect(() => {
    if (tab === "chat" && feedRef.current) feedRef.current.scrollTop = feedRef.current.scrollHeight;
  }, [messages, tab, tall]);

  // A reload or a closed tab stops Claude in the middle of its work. Ask first.
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  async function openThread(id: string) {
    if (busy) return;
    const turn = ++opened.current;
    setThreadId(id || null);
    setMessages([]);
    setTab("chat");
    if (!id) return inputRef.current?.focus();
    const res = await fetch(`/api/chat/${id}`, { cache: "no-store" });
    if (!res.ok) return;
    const { messages } = (await res.json()) as { messages: ChatMessage[] };
    if (turn === opened.current) setMessages(messages.map(toView));
  }

  async function removeThread() {
    if (busy || !threadId || !window.confirm("Delete this chat? Leads and drafts stay.")) return;
    await fetch(`/api/chat/${threadId}`, { method: "DELETE" });
    void openThread("");
    void loadThreads();
  }

  // Applies one stream event to the live assistant message.
  function apply(e: ChatEvent, liveId: string) {
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== liveId) return m;
        if (e.type === "text") return { ...m, parts: [...m.parts, { type: "text", text: e.text }] };
        if (e.type === "tool_start") return { ...m, parts: [...m.parts, { type: "tool", id: e.tool.id }], tools: { ...m.tools, [e.tool.id]: e.tool } };
        if (e.type === "tool_end") {
          const t = m.tools[e.id];
          return t ? { ...m, tools: { ...m.tools, [e.id]: { ...t, ok: e.ok, result: e.result } } } : m;
        }
        if (e.type === "error") return { ...m, meta: { ...m.meta, error: e.message } };
        if (e.type === "done") return { ...toView(e.message), live: false };
        return m;
      }),
    );
  }

  async function send(text: string, about: string[]) {
    const message = text.trim();
    if (!message || busy) return;
    opened.current++;
    setInput("");
    setOnly(null); // the next message is not about this lead
    setTab("chat");
    setBusy(true);
    const liveId = `live-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      { id: `user-${Date.now()}`, role: "user", parts: [{ type: "text", text: message }], tools: {}, about: about.length },
      { id: liveId, role: "assistant", parts: [], tools: {}, live: true },
    ]);
    const abort = new AbortController();
    abortRef.current = abort;
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, threadId, leadIds: about }),
        signal: abort.signal,
      });
      if (!res.ok || !res.body) {
        const json = await res.json().catch(() => ({}));
        apply({ type: "error", message: json.error ?? `The server answered ${res.status}.` }, liveId);
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line) continue;
          const event = JSON.parse(line) as ChatEvent;
          if (event.type === "thread") setThreadId(event.thread.id);
          else apply(event, liveId);
          // Claude finished a step: show the new leads and drafts at once.
          if (event.type === "tool_end" || event.type === "done") onChange();
        }
      }
    } catch (e) {
      if (!abort.signal.aborted) apply({ type: "error", message: String(e) }, liveId);
    } finally {
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== liveId) return m;
          // A tool that never finished (Stop, or a lost connection) must not spin forever.
          const tools = Object.fromEntries(
            Object.entries(m.tools).map(([id, t]) => [id, t.ok === undefined ? { ...t, ok: false, result: "Stopped before it finished." } : t]),
          );
          return { ...m, tools, live: false, meta: { ...m.meta, ...(abort.signal.aborted ? { stopped: true } : {}) } };
        }),
      );
      abortRef.current = null;
      setBusy(false);
      void loadThreads();
    }
  }

  const fill = (text: string, ids?: string[]) => {
    setOnly(ids ?? null);
    setInput(text);
    setTab("chat");
    inputRef.current?.focus();
  };
  useImperativeHandle(ref, () => ({
    // While Claude still works, the text goes in the box, so it is not lost.
    say: (text, ids) => (busy ? fill(text, ids) : void send(text, ids ?? [])),
    ask: fill,
  }));
  const submit = () => {
    if (busy || !input.trim()) return;
    void send(input, about);
  };

  const disabled = available !== null && !available.ok;
  const tips = about.length ? ["Rewrite these emails", "Find their email addresses"] : ["What needs my attention today?", "Find 10 cafes in Dehradun and their owners", "Write emails for the leads that have an address"];
  return (
    <section id="chat" aria-label="Chat with Claude">
      <div className="tabs">
        <button className={tab === "chat" ? "on" : ""} aria-pressed={tab === "chat"} onClick={() => setTab("chat")}>Chat</button>
        <button className={tab === "log" ? "on" : ""} aria-pressed={tab === "log"} onClick={() => setTab("log")}>Activity</button>
        <button onClick={() => setTall(!tall)} aria-expanded={tall}>{tall ? "Smaller" : "Larger"}</button>
      </div>
      <div className="feed" ref={feedRef}>
        {tab === "log" ? (
          log.length ? (
            <ol className="log">
              {log.map((e) => (
                <li key={e.id}>
                  <time dateTime={e.created_at}>{time(e.created_at)}</time>
                  <span><b>{WHO[e.who]}</b> {e.label}{e.undone_at ? " (undone)" : ""}</span>
                  {e.undoable && !e.undone_at && <button onClick={() => void act({ do: "undo", id: e.id })} aria-label={`Undo: ${e.label}`}>Undo</button>}
                </li>
              ))}
            </ol>
          ) : <p className="none">No changes yet.</p>
        ) : (
          <>
            {disabled && !available.ok && <p className="note">{available.reason}</p>}
            {loadError && <p className="note">{loadError}</p>}
            {!messages.length && !disabled && <p className="none">Tell Claude what to do. New leads and drafts appear in the sheet while it works. Only you can approve an email.</p>}
            {messages.map((m) => <Message key={m.id} m={m} />)}
          </>
        )}
      </div>
      <div className="ask">
        <div className="threads">
          <select aria-label="Open a chat" value={threadId ?? ""} disabled={busy} onChange={(e) => void openThread(e.target.value)}>
            <option value="">New chat</option>
            {threads.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>
          {threadId && <button className="quiet" disabled={busy} onClick={() => void openThread("")}>New chat</button>}
          {threadId && <button className="quiet" disabled={busy} onClick={() => void removeThread()}>Delete</button>}
        </div>
        {about.length > 0 && <p className="ctx">About {plural(about.length, only ? "lead" : "selected lead")} <button onClick={() => (only ? setOnly(null) : clearSelected())}>Clear</button></p>}
        {!input && !busy && !disabled && <div className="sug">{tips.map((t) => <button key={t} onClick={() => fill(t, only ?? undefined)}>{t}</button>)}</div>}
        <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <textarea
            ref={inputRef}
            aria-label="Message to Claude"
            placeholder={disabled ? "The chat is not available here." : "Tell Claude what to do"}
            rows={Math.min(5, input.split("\n").length + Math.floor(input.length / 70))}
            value={input}
            maxLength={8000}
            disabled={disabled}
            onChange={(e) => {
              setInput(e.target.value);
              if (!e.target.value) setOnly(null); // an empty box forgets the draft it was about
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
          />
          {busy ? <button type="button" onClick={() => abortRef.current?.abort()}>Stop</button> : <button className="go" disabled={disabled || !input.trim()}>Send</button>}
        </form>
      </div>
    </section>
  );
}
