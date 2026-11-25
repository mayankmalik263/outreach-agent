-- Outreach Agent: deploy upgrade. Run this once in the Supabase SQL editor,
-- after schema.sql. It is safe to run again.

-- 1. Send queue ---------------------------------------------------------------

alter table leads add column if not exists approved_at timestamptz;

create table if not exists app_state (
  key text primary key,
  value timestamptz not null
);
alter table app_state enable row level security;
insert into app_state (key, value) values ('next_send_at', now()) on conflict (key) do nothing;

-- Claims the oldest approved lead, if:
--   * the spacing time has passed (45–90 s after the last send), and
--   * the daily cap is not reached (the day is counted in p_tz).
-- It is atomic, so two callers (cron and dashboard) can never send the same lead.
create or replace function claim_next_lead(p_cap int, p_tz text default 'Asia/Kolkata')
returns setof leads
language plpgsql
security definer
set search_path = public
as $$
declare
  v_next timestamptz;
  v_sent int;
  v_id uuid;
begin
  select value into v_next from app_state where key = 'next_send_at' for update;
  if v_next is not null and v_next > now() then
    return;
  end if;

  select count(*) into v_sent from leads
  where sent_at >= (date_trunc('day', now() at time zone p_tz) at time zone p_tz);
  if v_sent >= p_cap then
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

-- 2. OAuth for the Claude connector ------------------------------------------

create table if not exists oauth_clients (
  client_id text primary key,
  client_name text,
  redirect_uris text[] not null,
  created_at timestamptz not null default now()
);

create table if not exists oauth_codes (
  code_hash text primary key,
  client_id text not null references oauth_clients(client_id) on delete cascade,
  redirect_uri text not null,
  code_challenge text not null,
  expires_at timestamptz not null,
  used boolean not null default false
);

create table if not exists oauth_tokens (
  token_hash text primary key,
  kind text not null check (kind in ('access', 'refresh')),
  client_id text not null references oauth_clients(client_id) on delete cascade,
  expires_at timestamptz not null,
  revoked boolean not null default false,
  created_at timestamptz not null default now()
);

alter table oauth_clients enable row level security;
alter table oauth_codes enable row level security;
alter table oauth_tokens enable row level security;
