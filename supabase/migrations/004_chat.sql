-- 004: in-app chat. Run once in the Supabase SQL Editor (after 003).
-- Each thread is one Claude Code conversation. session_id lets the next message continue it.

create table if not exists chat_threads (
  id uuid primary key default gen_random_uuid(),
  title text not null default 'New chat',
  session_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists chat_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references chat_threads(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null default '',
  -- Tool calls of an assistant turn: [{ id, name, input, ok, result }]
  tools jsonb not null default '[]'::jsonb,
  -- { duration_ms, turns, cost_usd, error, stopped }
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists chat_messages_thread_idx on chat_messages (thread_id, created_at);
create index if not exists chat_threads_updated_idx on chat_threads (updated_at desc);

-- Only the server (service role) reads and writes these tables.
alter table chat_threads enable row level security;
alter table chat_messages enable row level security;
