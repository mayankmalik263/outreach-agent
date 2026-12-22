-- Outreach Agent: problem-first outreach (plan.md, Phases 1–5).
-- Run this once in the Supabase SQL editor, after schema.sql and 002_deploy.sql. It is safe to run again.

-- 1. Evidence for each lead (Phase 1) -----------------------------------------

create table if not exists lead_sources (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  ref text not null,                 -- S1, S2, ... (unique per lead)
  kind text not null check (kind in ('page', 'job', 'review', 'stack', 'post')),
  url text,
  title text,
  excerpt text not null,
  fetched_at timestamptz not null default now(),
  unique (lead_id, ref)
);
create index if not exists lead_sources_lead on lead_sources (lead_id);

-- 2. Problem cards (Phase 2) ---------------------------------------------------

create table if not exists lead_problems (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  task text not null,
  trigger text,
  evidence jsonb not null,           -- [{ "source_id": "S2", "quote": "..." }]
  confidence text not null check (confidence in ('high', 'medium', 'low')),
  est_volume text,
  est_time_cost text,
  fix text not null,
  sample text,
  category text,
  chosen boolean not null default false,
  rejected boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists lead_problems_lead on lead_problems (lead_id);

alter table leads add column if not exists problem_id uuid references lead_problems(id) on delete set null;
alter table leads add column if not exists scanned_at timestamptz;
alter table leads add column if not exists note text;
-- Our own Message-ID header on the first email, so a follow-up can reply in the same thread.
alter table leads add column if not exists message_id_header text;
alter table leads add column if not exists replied_at timestamptz;
alter table leads add column if not exists reply_checked_at timestamptz;

-- 3. Follow-ups (Phase 5) ------------------------------------------------------

create table if not exists followups (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  body text not null,
  status text not null default 'drafted' check (status in ('drafted', 'approved', 'sending', 'sent', 'failed', 'cancelled')),
  approved_at timestamptz,
  sent_at timestamptz,
  gmail_message_id text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists followups_status on followups (status);
create index if not exists followups_sent_at on followups (sent_at);
-- One open follow-up per lead.
create unique index if not exists followups_one_open on followups (lead_id) where status in ('drafted', 'approved', 'sending');

-- 4. Free sample pages (Phase 5) -----------------------------------------------

create table if not exists samples (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  slug text not null unique,
  title text not null,
  content text not null,
  views int not null default 0,
  last_viewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists samples_lead on samples (lead_id);

-- Counts one view and returns the sample. Used by the public page /s/[slug].
create or replace function view_sample(p_slug text)
returns setof samples
language sql
security definer
set search_path = public
as $$
  update samples set views = views + 1, last_viewed_at = now() where slug = p_slug returning *;
$$;
revoke all on function view_sample(text) from public, anon, authenticated;

-- 5. Gmail scopes (Phase 5 reply check) ----------------------------------------

alter table gmail_accounts add column if not exists scopes text;

-- 6. Send queue: follow-ups share the spacing and the daily cap ------------------

create or replace function sent_count_today(p_tz text)
returns int
language sql
stable
security definer
set search_path = public
as $$
  select
    (select count(*) from leads where sent_at >= (date_trunc('day', now() at time zone p_tz) at time zone p_tz))::int
  + (select count(*) from followups where sent_at >= (date_trunc('day', now() at time zone p_tz) at time zone p_tz))::int;
$$;
revoke all on function sent_count_today(text) from public, anon, authenticated;

create or replace function claim_next_lead(p_cap int, p_tz text default 'Asia/Kolkata')
returns setof leads
language plpgsql
security definer
set search_path = public
as $$
declare
  v_next timestamptz;
  v_id uuid;
begin
  select value into v_next from app_state where key = 'next_send_at' for update;
  if v_next is not null and v_next > now() then
    return;
  end if;
  if sent_count_today(p_tz) >= p_cap then
    return;
  end if;

  select id into v_id from leads
  where status = 'approved'
  order by approved_at nulls first, updated_at
  limit 1
  for update skip locked;
  if v_id is null then
    return;
  end if;

  update app_state set value = now() + make_interval(secs => 45 + floor(random() * 46)::int)
  where key = 'next_send_at';

  return query
  update leads set status = 'sending', updated_at = now()
  where id = v_id
  returning *;
end;
$$;
revoke all on function claim_next_lead(int, text) from public, anon, authenticated;

create or replace function claim_next_followup(p_cap int, p_tz text default 'Asia/Kolkata')
returns setof followups
language plpgsql
security definer
set search_path = public
as $$
declare
  v_next timestamptz;
  v_id uuid;
begin
  select value into v_next from app_state where key = 'next_send_at' for update;
  if v_next is not null and v_next > now() then
    return;
  end if;
  if sent_count_today(p_tz) >= p_cap then
    return;
  end if;

  -- Only follow-ups whose lead was sent and has not replied or opted out.
  select f.id into v_id from followups f
  join leads l on l.id = f.lead_id
  where f.status = 'approved' and l.status = 'sent'
  order by f.approved_at nulls first, f.updated_at
  limit 1
  for update of f skip locked;
  if v_id is null then
    return;
  end if;

  update app_state set value = now() + make_interval(secs => 45 + floor(random() * 46)::int)
  where key = 'next_send_at';

  return query
  update followups set status = 'sending', updated_at = now()
  where id = v_id
  returning *;
end;
$$;
revoke all on function claim_next_followup(int, text) from public, anon, authenticated;

-- 7. Row level security: no policies, so only the service role key can read these tables.

alter table lead_sources enable row level security;
alter table lead_problems enable row level security;
alter table followups enable row level security;
alter table samples enable row level security;

-- 8. New campaign ---------------------------------------------------------------

insert into campaigns (name, goal) values
  ('ai-automation', 'Sell a small AI system that removes one repeatable task')
on conflict (name) do nothing;
