-- Outreach Agent schema. Run this once in the Supabase SQL editor.

create extension if not exists pgcrypto;

create table if not exists campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  goal text not null,
  created_at timestamptz not null default now()
);

create table if not exists leads (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references campaigns(id) on delete cascade,
  full_name text not null,
  first_name text,
  last_name text,
  title text,
  company text,
  domain text,
  linkedin_url text,
  location text,
  apollo_id text,
  email text,
  email_source text,
  research text,
  status text not null default 'new' check (status in (
    'new', 'no_email', 'ready', 'drafted', 'approved', 'sending',
    'sent', 'replied', 'skipped', 'do_not_contact', 'failed'
  )),
  subject text,
  body text,
  gmail_message_id text,
  gmail_thread_id text,
  sent_at timestamptz,
  error text,
  source text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists leads_campaign_status on leads (campaign_id, status);
create index if not exists leads_email on leads (lower(email));
create index if not exists leads_sent_at on leads (sent_at);

-- One connected Gmail account (single-user app).
create table if not exists gmail_accounts (
  id int primary key default 1 check (id = 1),
  email text not null,
  refresh_token text not null,
  updated_at timestamptz not null default now()
);

-- The app uses the service role key on the server only.
-- RLS with no policies blocks the public anon key from all tables.
alter table campaigns enable row level security;
alter table leads enable row level security;
alter table gmail_accounts enable row level security;

insert into campaigns (name, goal) values
  ('internship', 'Summer 2027 internship in AI, full stack, or AI product work'),
  ('crm-sales', 'Sell a CRM or custom AI business system to small businesses')
on conflict (name) do nothing;
