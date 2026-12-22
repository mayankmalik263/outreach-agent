"use client";
// The in-app chat. Mayank writes; Claude (Claude Code on this computer) uses the outreach tools.
// Tool results show as cards. Claude can not approve or send: that stays in the dashboard.
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Markdown } from "@/components/markdown";
import { btn, Icon, TopBar } from "@/components/notebook";
import type { ChatEvent, ChatMessage, ChatPart, ChatThread, ChatTool } from "@/lib/chat";
import { ToolCard } from "./tool-card";

type Available = { ok: true } | { ok: false; reason: string };
// A message on screen: saved, or the one that is streaming now.
type View = { id: string; role: "user" | "assistant"; parts: ChatPart[]; tools: Record<string, ChatTool>; meta?: ChatMessage["meta"]; live?: boolean };

const STARTERS = [
  "What needs my attention today?",
  "Find 10 founders of boutique recruitment agencies in Manchester and find their emails.",
  "Scan the leads that have an email and save problem cards. Do not draft yet.",
  "Draft emails for the leads that have a problem card.",
  "Draft the follow-ups that are due.",
  "Check replies and show my stats.",
];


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

function when(iso: string): string {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString([], { day: "numeric", month: "short" });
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
      {bits.length > 0 && <p className="mt-2 text-xs text-muted">{bits.join(" · ")}</p>}
    </>
  );
}

// One message: a small round label, then the content.
function Entry({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[4.5rem_minmax(0,1fr)] sm:gap-4">
      <div>
        <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${label === "Claude" ? "bg-lilac" : "bg-tint"}`}>{label}</span>
      </div>
      <div className="min-w-0">{children}</div>
    </div>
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
    const text = m.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
    return (
      <Entry label="You">
        <p className="whitespace-pre-wrap text-[15px] font-medium leading-relaxed">{text}</p>
      </Entry>
    );
  }
  let step = 0;
  return (
    <Entry label="Claude">
      <div className="space-y-3">
        {blocks(m).map((b, i) =>
          b.kind === "text" ? (
            <div key={i} className="chat-md text-[15px] leading-relaxed">
              <Markdown source={b.text} />
            </div>
          ) : (
            <ol key={i} aria-label="Steps Claude took" className="overflow-hidden rounded-[20px] bg-inset">
              {b.ids.map((id) => (
                <ToolCard key={id} tool={m.tools[id]} step={++step} />
              ))}
            </ol>
          ),
        )}
        {m.live && (
          <p className="flex items-center gap-2 text-xs text-muted">
            <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-info" /> Claude is working…
          </p>
        )}
      </div>
      <Meta meta={m.meta} />
    </Entry>
  );
}

export default function Chat() {
  const router = useRouter();
  const [available, setAvailable] = useState<Available | null>(null);
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<View[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // The dashboard's "Ask Claude" links put a message in ?q=. It only fills the box; you still press Send.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("q");
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (q) setInput(q);
  }, []);
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const loadThreads = useCallback(async () => {
    const res = await fetch("/api/chat", { cache: "no-store" });
    if (res.status === 401) {
      router.replace("/login?next=/chat");
      return;
    }
    const json = await res.json();
    setAvailable(json.available);
    setThreads(json.threads ?? []);
    setLoadError(json.error ?? null);
  }, [router]);

  useEffect(() => {
    // Load the chat list once when the page opens.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadThreads();
  }, [loadThreads]);

  useEffect(() => {
    // Scroll only when there are messages, so the empty page starts at its heading.
    if (messages.length) bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  async function openThread(id: string) {
    if (busy) return;
    setThreadId(id);
    setMessages([]);
    const res = await fetch(`/api/chat/${id}`, { cache: "no-store" });
    if (!res.ok) return;
    const json = (await res.json()) as { messages: ChatMessage[] };
    setMessages(json.messages.map(toView));
  }

  function newChat() {
    if (busy) return;
    setThreadId(null);
    setMessages([]);
    inputRef.current?.focus();
  }

  async function removeThread(id: string) {
    if (busy || !window.confirm("Delete this chat? Leads and drafts stay.")) return;
    await fetch(`/api/chat/${id}`, { method: "DELETE" });
    if (id === threadId) newChat();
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

  async function send(text: string) {
    const message = text.trim();
    if (!message || busy) return;
    setInput("");
    setBusy(true);
    const liveId = `live-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      { id: `user-${Date.now()}`, role: "user", parts: [{ type: "text", text: message }], tools: {} },
      { id: liveId, role: "assistant", parts: [], tools: {}, live: true },
    ]);
    const abort = new AbortController();
    abortRef.current = abort;
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, threadId }),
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

  const disabled = available !== null && !available.ok;

  const title = threads.find((t) => t.id === threadId)?.title ?? "New chat";

  return (
    <div className="mx-auto flex h-dvh w-full max-w-[1360px] flex-col gap-5 px-4 pt-5 pb-4 sm:px-6">
      <TopBar />
      <div className="flex min-h-0 flex-1 gap-5">
      <aside aria-label="Chats" className="hidden w-64 shrink-0 flex-col rounded-[26px] bg-card/60 p-4 lg:flex">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-medium tracking-tight">Chats</h2>
          <button type="button" onClick={newChat} className={btn} disabled={busy}>
            + New chat
          </button>
        </div>
        <nav className="-mx-1 flex-1 overflow-y-auto">
          {threads.length === 0 && <p className="px-1 text-xs text-muted">No chats yet.</p>}
          {threads.map((t) => (
            <div key={t.id} className={`group mb-1 flex items-center rounded-[16px] px-3 ${t.id === threadId ? "bg-card shadow-float" : "hover:bg-card/70"}`}>
              <button type="button" onClick={() => openThread(t.id)} className="min-w-0 flex-1 py-1.5 text-left" aria-current={t.id === threadId ? "true" : undefined}>
                <span className="block truncate text-sm">{t.title}</span>
                <span className="block text-[11px] text-muted">{when(t.updated_at)}</span>
              </button>
              <button
                type="button"
                onClick={() => removeThread(t.id)}
                className="grid h-8 w-8 place-items-center rounded-full text-muted opacity-0 group-hover:opacity-100 hover:text-warn focus:opacity-100"
                aria-label={`Delete chat ${t.title}`}
              >
                <Icon name="cross" size={14} />
              </button>
            </div>
          ))}
        </nav>
        <p className="mt-3 text-xs leading-relaxed text-muted">Claude finds leads and writes drafts. Only you approve and send, in Review.</p>
      </aside>

      <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[26px] bg-card/75 shadow-float">
        <header className="flex items-center justify-between gap-3 border-b border-line-soft px-5 py-4 sm:px-8">
          <div className="min-w-0">
            <h1 className="truncate text-[22px] font-medium tracking-[-0.02em]">{title}</h1>
            <p className="mt-1"><span className="rounded-full bg-lilac px-2.5 py-0.5 text-xs">Claude Code · this computer · outreach tools only</span></p>
          </div>
          <div className="flex items-center gap-2 lg:hidden">
            {threads.length > 0 && (
              <select
                aria-label="Open a chat"
                value={threadId ?? ""}
                onChange={(e) => (e.target.value ? void openThread(e.target.value) : newChat())}
                disabled={busy}
                className="min-h-11 max-w-[9rem] rounded-full bg-tint px-3 text-sm"
              >
                <option value="">Chats…</option>
                {threads.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            )}
            <button type="button" onClick={newChat} className={btn} disabled={busy}>
              New
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-5 py-6 sm:px-8">
            {disabled && <p className="rounded-[14px] bg-peach px-4 py-2.5 text-sm text-warn">{!available.ok && available.reason}</p>}
            {loadError && <p className="rounded-[14px] bg-peach px-4 py-2.5 text-sm text-warn">{loadError}</p>}
            {messages.length === 0 && !disabled && (
              <div className="py-6">
                <h2 className="text-[34px] font-normal leading-tight tracking-[-0.03em]">What should Claude do today?</h2>
                <p className="mt-1 max-w-2xl text-muted">Find businesses, find emails, scan for one repeated task, and draft emails. Every draft goes to Review, where only you approve it.</p>
                <div className="mt-5 flex flex-wrap gap-2">
                  {STARTERS.map((s) => (
                    <button key={s} type="button" onClick={() => send(s)} className="flex min-h-11 items-center gap-3 rounded-full bg-card px-4 py-2 text-left text-sm shadow-float hover:bg-tint">
                      {s}
                      <Icon name="play" size={10} className="shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m) => (
              <Message key={m.id} m={m} />
            ))}
            <div ref={bottomRef} />
          </div>
        </div>

        <form
          className="px-5 pb-4 sm:px-8"
          onSubmit={(e) => {
            e.preventDefault();
            void send(input);
          }}
        >
          <div className="mx-auto w-full max-w-4xl">
            <div className="flex items-end gap-2 rounded-[26px] border border-line bg-card p-2 pl-3 shadow-float">
              <label htmlFor="chat-input" className="sr-only">
                Message Claude
              </label>
              <textarea
                id="chat-input"
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void send(input);
                  }
                }}
                rows={Math.min(6, Math.max(2, input.split("\n").length))}
                placeholder={disabled ? "The chat is not available here." : "Ask Claude to find, scan, or draft…"}
                disabled={disabled}
                className="min-h-[44px] flex-1 resize-none bg-transparent px-2 py-1.5 text-[15px] outline-none placeholder:text-muted"
              />
              {busy ? (
                <button type="button" onClick={() => abortRef.current?.abort()} className={btn}>
                  Stop
                </button>
              ) : (
                <button type="submit" aria-label="Send" className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-ink text-white hover:bg-ink/85 disabled:opacity-40" disabled={disabled || !input.trim()}>
                  <Icon name="send" size={17} />
                </button>
              )}
            </div>
            <p className="mt-1.5 px-3 text-[11px] text-muted">Enter to send · Shift+Enter for a new line</p>
          </div>
        </form>
      </section>
      </div>
    </div>
  );
}
