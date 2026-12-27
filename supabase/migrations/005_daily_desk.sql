-- 005: Daily desk. Run once in the Supabase SQL Editor (after 004). It is safe to run again.
-- It only adds columns and tables. It does not change or delete any lead.

-- 1. Lead sheet: tags, your notes, the deal stage, and "do not send before".
alter table leads add column if not exists tags text[] not null default '{}';
alter table leads add column if not exists my_notes text;
alter table leads add column if not exists deal_stage text check (deal_stage in ('call', 'proposal', 'won', 'lost'));
alter table leads add column if not exists send_after timestamptz;

-- 2. Saved filters of the lead sheet.
create table if not exists saved_views (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  filter jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- 3. Email templates. Fields: {first_name} {company} {task} {quote}
create table if not exists templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  subject text not null default '',
  body text not null default '',
  updated_at timestamptz not null default now()
);

-- 4. Activity: what you and Claude changed, with the old values, so a change can be undone.
create table if not exists activity (
  id uuid primary key default gen_random_uuid(),
  who text not null check (who in ('you', 'claude', 'app')),
  label text not null,
  changes jsonb not null default '[]'::jsonb,
  undoable boolean not null default false,
  undone_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists activity_created on activity (created_at desc);
create index if not exists activity_changes on activity using gin (changes jsonb_path_ops);

-- 5. Follow-up sequence: working days after the email before it.
create table if not exists sequence_steps (
  step int primary key check (step between 1 and 3),
  days int not null check (days between 1 and 60),
  enabled boolean not null
);
insert into sequence_steps (step, days, enabled) values (1, 4, true), (2, 7, true), (3, 14, false)
on conflict (step) do nothing;

-- Only the server (service role) reads and writes these tables.
alter table saved_views enable row level security;
alter table templates enable row level security;
alter table activity enable row level security;
alter table sequence_steps enable row level security;
