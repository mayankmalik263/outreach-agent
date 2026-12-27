<div align="center">

# ✉️ Outreach Agent

**An AI cold-email agent that you drive from Claude.**
Tell Claude who to reach. It finds the people, verifies their work emails, reads their company websites, and writes one personal email for each person.
You approve each email with one click, and the app sends it from your own Gmail.

[![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)](https://nextjs.org)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Supabase](https://img.shields.io/badge/Supabase-Postgres-3FCF8E?logo=supabase&logoColor=white)](https://supabase.com)
[![MCP](https://img.shields.io/badge/MCP-stdio%20%2B%20HTTP-8A2BE2)](https://modelcontextprotocol.io)
[![OAuth 2.1](https://img.shields.io/badge/OAuth-2.1%20%2B%20PKCE-orange)](https://oauth.net/2.1/)
[![Gmail API](https://img.shields.io/badge/Gmail%20API-send%20%2B%20metadata-EA4335?logo=gmail&logoColor=white)](https://developers.google.com/gmail/api)
[![Firecrawl](https://img.shields.io/badge/Firecrawl-Alexandria-FF6B00)](https://firecrawl.dev)

[How it works](#-how-it-works) ·
[Features](#-features) ·
[Architecture](#-architecture) ·
[Setup](#-setup) ·
[Deploy](#-deploy-to-vercel) ·
[Connect Claude](#-connect-claude) ·
[Security](#-security-model) ·
[Roadmap](#-roadmap)

</div>

---

## 💡 Why I built this

Most cold-email tools either blast the same template to thousands of people, or ask you to write every email by hand.
I wanted a third option:

- **Claude does the research and the writing.** Each email names one real, specific fact about the person's company.
- **A human stays in control.** Nothing is sent until I approve it. The app has a daily limit and spaces out the emails, so my Gmail account stays healthy.
- **One app, used from anywhere.** The same tools work from Claude Code on my laptop, from claude.ai, and from the Claude mobile app, through a secure MCP connector.

I use it for internship outreach to startup founders. It is built so that a new campaign (for example, selling a CRM to small businesses) needs only a new Markdown file, its name in the campaign list in `src/lib/mcp-tools.ts`, and one row in the `campaigns` table.

---

## ⚙️ How it works

```text
You  ─►  "Find 10 founders of small AI startups in Bengaluru and draft internship emails."
            │
            ▼
Claude (Code, Desktop, web, or mobile)
            │  MCP tools
            ▼
┌───────────────────────────────────────────────────────────────────────────┐
│  1. find_leads        Plain-language people search (Village → Apollo)      │
│  2. find_emails       Verified work-email waterfall (QuickEnrich → Enrow → │
│                       Apollo), only on the company's own domain            │
│  3. scan_business     Public evidence: site pages, tool fingerprints, job  │
│                       posts, Maps reviews  → an evidence pack (S1, S2, …)  │
│  4. save_problems     1–3 problem cards; the server checks every quote     │
│  5. get_writing_brief Your facts, core pitch, rules, campaign, playbooks   │
│  6. save_draft        Saves the email; style checks block weak drafts      │
└───────────────────────────────────────────────────────────────────────────┘
            │
            ▼
Dashboard  ─►  you read, edit, and click  "Approve & send"
            │
            ▼
Send queue ─►  1 email every 45–90 s, max 10 per day  ─►  Gmail API (your account)
```

Claude **cannot** approve or send. The MCP tools stop at `save_draft`. Only the signed-in owner can approve an email in the dashboard.

---

## ✨ Features

| | Feature | Details |
|---|---|---|
| 🔎 | **Plain-language lead search** | "Founders of small AI startups in Bengaluru" goes straight to Village people search. Apollo people search is the automatic fallback (Firecrawl can ask you to accept the Apollo terms first). |
| 🌐 | **Web lead search** | When people search finds no one, Claude searches the web, reads About and Team pages, and saves the founders it finds. Local only (Agent Reach and Scrapling). |
| 📧 | **Verified email waterfall** | Cheapest provider first: QuickEnrich, then Enrow, then Apollo match. Free-mail addresses and addresses on another company's domain are rejected. |
| 🧠 | **Problem-first personalization** | `scan_business` collects public evidence about one business. Claude names one repeated manual task in a problem card, and the server rejects any quote that is not word for word in the saved source. Each email is about that one task. |
| 🧾 | **Draft checks** | `save_draft` blocks sales drafts with no problem card, no opt-out line, or more than 1 link, and warns about length, banned phrases, and unused evidence. |
| 🔁 | **Follow-up sequence** | Up to 3 short follow-ups in the same Gmail thread (`In-Reply-To` and `References`). You set the working days for each one in the desk. You approve each one, a reply or a deal move stops the sequence, and each one counts toward the daily cap. |
| 📬 | **Reply check** | Reads only the senders of each sent thread (`gmail.metadata`). A reply marks the lead "replied" and cancels its follow-up. A bounce marks it "failed". |
| 🎁 | **Free sample pages** | `save_sample` publishes a small result made from public data at `/s/<slug>`. The dashboard shows the view count (your own visits do not count). |
| 💬 | **Chat next to the sheet** | The chat along the bottom of the desk runs Claude Code on your computer with only the outreach tools. New leads and drafts appear in the sheet while it works. Tick leads to ask about only those leads. |
| 📋 | **Live lead sheet** | All leads in one sheet that refreshes every 5 seconds: edit in place, search, sort, filters, tags, saved views, bulk actions, CSV import and export for Excel. |
| ↩️ | **Activity and undo** | Each change by you or Claude is in one list with an Undo button. Undo never approves an email and never touches a sent one. |
| ⌨️ | **Fast review** | One draft at a time with its evidence and checks. Keys: `A` approve, `S` skip, `E` edit, `R` ask for a rewrite. |
| 📅 | **Calendar, deals, templates** | See and move the day of each approved email, move leads from Contacted to Won, and fill saved email templates. |
| 📊 | **Stats** | Reply rate by campaign, by problem category, and by confidence. |
| 🗂️ | **Campaigns as Markdown** | `config/profile.md` (your facts and core pitch), `config/rules.md`, and `config/campaigns/*.md`. Claude reads them before it writes. |
| ✅ | **One-click approve & send** | The email goes out within about a minute. "Cancel send" stops it before it goes. |
| 🛡️ | **Account-safe sending** | Daily cap (default 10), 45–90 s spacing, atomic claim (no double sends), duplicate checks. |
| 🕘 | **Office hours only** | Emails go out Monday to Friday, 9:00–17:00 in the recipient's own time zone. An email that is approved at night waits. |
| ⚡ | **Send now** | Sends a draft, an approved email or a follow-up at once, at any time of the day. It is in Review, Leads, Calendar and Follow-ups. The text checks, the do-not-contact list, pause, the bounce stop and the daily cap still apply. |
| 🔢 | **Exact counts in the chat** | The app counts drafts, approved and sent emails from the database, gives the numbers to Claude with each message, and prints them under each answer. |
| 🚦 | **Checks at send time** | Plain code checks each email when you approve it and again before it leaves: opt-out line, one link, no placeholders, valid address, do-not-contact list. "Do not contact" on one person covers the company. |
| 🛑 | **Bounce stop and pause** | Sending stops when 3 or more of the last 50 emails, and more than 5%, bounce. Only the owner can pause or resume, in the dashboard. |
| 🗺️ | **Free lead search and website check** | `find_businesses` searches OpenStreetMap. `check_sites` reads home pages for simple facts. Both use no credits. |
| 🔌 | **Two MCP transports** | Local stdio server for Claude Code / Desktop, and a remote Streamable HTTP endpoint (`/api/mcp`) for the Claude connector. |
| 🔐 | **Own OAuth 2.1 server** | Dynamic client registration, PKCE (S256), single-use codes, hashed tokens, refresh-token rotation, and an owner consent page. |
| 👤 | **Owner-only app** | Google sign-in limited to one email address, signed session cookie, and route protection in `proxy.ts`. |
| ⏱️ | **Works with the laptop off** | Supabase `pg_cron` calls the queue every minute after you deploy. |

---

## 🏗️ Architecture

```mermaid
flowchart LR
    subgraph Clients
        CC[Claude Code / Desktop<br/>stdio MCP]
        CW[claude.ai · mobile<br/>custom connector]
        U[You<br/>dashboard]
    end

    subgraph App["Next.js 16 app (Vercel)"]
        P[proxy.ts<br/>owner session]
        MCP["/api/mcp<br/>Streamable HTTP"]
        OA["OAuth 2.1 server<br/>/api/oauth/*"]
        D[Daily desk<br/>+ /api/desk]
        Q["/api/queue/tick"]
        T[mcp-tools.ts<br/>21 tools]
    end

    subgraph Data
        SB[(Supabase Postgres<br/>leads · campaigns<br/>oauth · app_state)]
        CRON[pg_cron<br/>every minute]
    end

    FC[Firecrawl Alexandria<br/>Village · Apollo<br/>QuickEnrich · Enrow]
    GM[Gmail API<br/>gmail.send · gmail.metadata]

    CC --> T
    CW -- Bearer token --> MCP --> T
    CW -. sign-in .-> OA
    U --> P --> D
    T --> FC
    T --> SB
    D --> SB
    CRON --> Q --> SB
    Q --> GM
```

### Approve & send: what happens

```mermaid
sequenceDiagram
    actor You
    participant Dash as Dashboard
    participant API as /api/desk
    participant DB as Supabase
    participant Q as processQueue()
    participant G as Gmail API

    You->>Dash: Approve & send
    Dash->>API: PATCH status=approved
    API->>DB: set approved, approved_at
    API-->>Dash: 200 (UI updates)
    API->>Q: after(): try the queue now
    Q->>DB: oldest approved lead that may go now
    Note over Q,DB: checks pause, bounce rate, daily cap, blocklist, text, send window,<br/>then claims the slot and the lead (atomic), sets "sending"
    DB-->>Q: lead (or nothing)
    Q->>G: users.messages.send
    G-->>Q: message id, thread id
    Q->>DB: status = sent
    Note over Q,DB: Other approved emails wait 45–90 s.<br/>pg_cron (or the open dashboard) calls the queue again.
```

### Lead lifecycle

```mermaid
stateDiagram-v2
    [*] --> new: find_leads
    new --> ready: find_emails (found)
    new --> no_email: find_emails (none)
    ready --> drafted: save_draft
    ready --> skipped: website down
    drafted --> approved: you approve
    drafted --> skipped: you skip
    approved --> drafted: cancel send
    approved --> sending: queue claims it
    sending --> sent
    sending --> failed
    sent --> replied: mark replied
    drafted --> do_not_contact
    sent --> do_not_contact
```

---

## 🧰 Tech stack

| Layer | Choice | Why |
|---|---|---|
| App | **Next.js 16** (App Router, Turbopack, Cache Components), **React 19**, **TypeScript** | One codebase for the dashboard, API, OAuth server, and MCP endpoint |
| Styling | **Tailwind CSS 4** | Fast, clean UI (light mode only) |
| Database | **Supabase Postgres** | Row Level Security on, service-role key on the server only, `pg_cron` + `pg_net` for the queue timer |
| AI agent | **Claude** through the **Model Context Protocol** (`@modelcontextprotocol/sdk`) | No model API key in the app: Claude is the agent |
| In-app chat | **Claude Agent SDK** (`@anthropic-ai/claude-agent-sdk`) | Runs Claude Code locally with your Claude login and an in-process MCP server |
| Lead data | **Firecrawl Alexandria** (`/v2/scrape` with `alexandria`, `/v2/map`) | One key for Village, Apollo, QuickEnrich, Enrow, TheirStack job posts, Maps reviews, and site pages |
| Local scraper | **Scrapling** CLI (optional, local only) | Reads most site pages for free, and gets past sites that block Firecrawl. Off on Vercel |
| Email | **Gmail API** with Google OAuth | Mail goes from your real account; scopes are `gmail.send` and `gmail.metadata` (headers only, for the reply check) |
| Validation | **Zod** | Tool inputs and API bodies |
| Hosting | **Vercel** + **Supabase** | Both free plans are enough |

---

## 🔧 MCP tools

| Tool | What it does | Cost (Firecrawl credits) |
|---|---|---|
| `get_writing_brief` | Your profile, the required core pitch, the rules, the campaign, and (for sales) the niche playbooks and example emails. Claude reads it first. | free |
| `find_leads` | Searches people from a plain-language prompt and saves new leads. Skips duplicates and "do not contact". | ~5 per person |
| `search_web` | Searches the web for pages that name a founder or director. Local only (Agent Reach). | free |
| `read_page` | Reads one public web page as text. Local only (Scrapling, then Agent Reach). | free |
| `add_leads` | Saves people that Claude found on the web: full name and the company's own domain, one person per company. | free |
| `find_emails` | Finds a verified work email for each lead (waterfall, stops at the first hit). | ~10–30 per email found; misses are free |
| `research_company` | Internship campaign: a short summary of the company website. | ~1 |
| `scan_business` | Sales campaigns: reads up to 7 site pages, tool fingerprints in the home page HTML, recent job posts, and optional Maps reviews. Returns an evidence pack. | ~2–10, +20 per job post found, +20 for reviews |
| `get_evidence` | Returns the saved evidence pack again. | free |
| `save_problems` | Saves 1–3 problem cards. Every quote must be in the saved source, word for word. | free |
| `skip_lead` | Skips a lead with a reason (no clear problem, not a fit). | free |
| `save_draft` | Saves the subject and body for your review, after the style checks. | free |
| `find_businesses` | Finds local businesses of one kind around a place on OpenStreetMap (18 kinds). Returns companies, not people. | free |
| `check_sites` | Reads the home page and sitemap of up to 20 websites: tools in use, ads tags, old copyright year, printed emails. | free |
| `remove_leads` | Clears old unsent emails and leads from the lists. Nothing is deleted: the dashboard can put them back. | free |
| `list_leads` | Lists leads with the chosen problem, your notes ("wrong problem"), the exact counts of the desk, the cap, and the queue. | free |
| `list_due_followups` | Sent leads with no reply after N working days. | free |
| `save_followup` | Saves one follow-up draft for the same thread. | free |
| `save_sample` | Publishes a free sample page and returns its link. | free |
| `check_replies` | Runs the reply check now. | free |
| `get_stats` | Reply rates by campaign, category, and confidence. | free |

There is deliberately **no** approve or send tool.

---

## 📁 Project structure

```text
outreach-agent/
├── config/                     # What Claude reads before it writes
│   ├── profile.md              #   your facts, proof points, required core pitch
│   ├── rules.md                #   sending and content rules
│   ├── campaigns/              #   one Markdown file per campaign
│   ├── playbooks/              #   common repeated tasks per niche (ideas, never evidence)
│   └── examples/               #   good and bad problem-first emails
├── mcp/server.mts              # Local stdio MCP server (Claude Code / Desktop)
├── scripts/
│   ├── check-mcp.mts           # Starts the MCP server and lists its tools
│   ├── call-tool.mts           # Calls one tool on a fresh server
│   ├── test-oauth.mts          # End-to-end connector test (13 checks)
│   ├── test-chat.mts           # Chat API test (5 checks, 2 real Claude turns)
│   ├── test-sending.mts        # Offline tests: send window, checks, bounce stop, queue
│   ├── check-db.mts            # Checks that migration 003 is in place
│   └── probe-sources.mts       # Phase 0 probe: map, scrape, jobs, Maps, credits
├── supabase/
│   ├── schema.sql              # Tables: campaigns, leads, gmail_accounts
│   ├── migrations/002_deploy.sql  # Queue (claim_next_lead) + OAuth tables
│   ├── migrations/003_problems.sql # Evidence, problem cards, follow-ups, samples
│   ├── migrations/004_chat.sql     # Chat threads and messages
│   ├── migrations/005_daily_desk.sql # Tags, notes, deals, templates, views, activity, sequence
│   └── cron.sql                # pg_cron job that calls the queue every minute
└── src/
    ├── proxy.ts                # Owner-only route protection
    ├── app/
    │   ├── page.tsx · desk.css # The desk
    │   ├── login/              # Sign in with Google
    │   ├── s/[slug]/           # Public free sample page (view count)
    │   ├── oauth/authorize/    # Consent page for the Claude connector
    │   └── api/
    │       ├── mcp/            # Remote MCP endpoint (Bearer token)
    │       ├── oauth/          # register · token · authorize
    │       ├── well-known/     # OAuth discovery (served at /.well-known/*)
    │       ├── auth/           # owner sign-in + Gmail connection, callback, sign-out
    │       ├── queue/tick/     # sends at most one approved email
    │       ├── desk/           # every owner action: edit, approve, move, tag, import, undo
    │       ├── leads/[id]/     # detail of one lead: evidence, checks, history
    │       ├── sending/        # pause and resume the queue (owner only)
    │       ├── replies/        # run the reply check
    │       ├── chat/           # chat turn (NDJSON stream), list, open, delete
    │       └── state/          # live data of the desk
    ├── components/desk/        # Sheet, Review, Calendar, Deals, Follow-ups, Templates, Results, chat
    └── lib/
        ├── mcp-tools.ts        # The 21 tools (shared by both MCP transports)
        ├── leads.ts            # Search, email waterfall, research
        ├── webleads.ts         # Web lead search (local only)
        ├── scan.ts             # Evidence: pages, fingerprints, jobs, reviews
        ├── scrapling.ts        # Local Scrapling CLI fallback
        ├── problems.ts         # Problem cards + quote check
        ├── style.ts            # Draft checks
        ├── chat.ts             # Chat turns with the Claude Agent SDK, saved threads
        ├── followups.ts · samples.ts · stats.ts
        ├── firecrawl.ts        # Firecrawl REST client
        ├── gmail.ts            # Google OAuth, Gmail send, thread headers
        ├── sender.ts           # Queue, daily cap, pause, bounce stop, follow-ups, reply check
        ├── counts.ts           # The one place that counts leads for the chat
        ├── window.ts           # Send window in the recipient's time zone
        ├── gate.ts             # Last check before an email leaves, do-not-contact list
        ├── desk.ts · stages.ts # Owner actions, one stage per lead
        ├── activity.ts · tracker.ts # Change list and undo
        ├── plan.ts · csv.ts · template.ts # Send calendar, Excel files, email templates
        ├── removed.ts          # Remove old leads from the lists, and put them back
        ├── signals.ts          # Free facts from page HTML, published emails
        ├── sitecheck.ts        # Plain reader for public websites
        ├── businesses.ts       # Free business search (OpenStreetMap)
        ├── oauth.ts            # OAuth 2.1 server logic
        ├── session.ts          # Signed owner session cookie
        ├── brief.ts · db.ts · env.ts
```

---

## 🚀 Setup

### Prerequisites

- Node.js 20.11+ and npm
- A **Supabase** project (free plan)
- A **Firecrawl** API key
- A **Google Cloud** project (free)
- **Claude** (Claude Code, Claude Desktop, or a claude.ai plan with custom connectors)

### 1. Install

```powershell
git clone https://github.com/mayankmalik263/outreach-agent.git
cd outreach-agent
npm install
Copy-Item .env.example .env.local
```

### 2. Environment variables

| Variable | Where to get it |
|---|---|
| `FIRECRAWL_API_KEY` | firecrawl.dev dashboard |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API (use the **service_role / secret** key) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google Cloud → Google Auth Platform → Clients (Web application) |
| `APP_URL` | `http://localhost:3001` locally, your Vercel URL in production |
| `OWNER_EMAIL` | The one Google account that may sign in |
| `SESSION_SECRET`, `CRON_SECRET` | Random values (see below) |
| `APP_TZ` | Time zone for the daily cap, for example `Asia/Kolkata` |
| `SEND_WINDOW` | Optional. Office hours at the recipient, Monday to Friday. Default `09:00-17:00`. `off` turns it off |
| `DO_NOT_CONTACT` | Optional. Addresses and domains that must never get an email, separated by commas |
| `RAMP_START` | Optional, for a new mailbox. First day (`YYYY-MM-DD`): the cap starts at 3 and gains 1 each day, up to `DAILY_CAP` |
| `SENDER_NAME`, `DAILY_CAP` | Your display name, and the daily limit (default 10, max 50) |
| `CHAT_MODEL`, `CHAT_DISABLED`, `CHAT_SESSION_DIR` | Optional: the chat model, `1` to turn the chat off, and the folder for chat sessions |
| `SCRAPLING_DISABLED`, `SCRAPLING_BIN`, `AGENT_REACH_DISABLED`, `AGENT_REACH_BIN` | Optional, local only: turn a tool off, or point at its command |

Make each secret with:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

### 3. Database

In the Supabase **SQL Editor**, run these files in this order:

1. `supabase/schema.sql`
2. `supabase/migrations/002_deploy.sql`
3. `supabase/migrations/003_problems.sql`
4. `supabase/migrations/004_chat.sql` (the in-app chat)
5. `supabase/migrations/005_daily_desk.sql` (tags, notes, deals, templates, saved views, activity and undo)

Then check files 1 to 3 with `npx tsx scripts/check-db.mts`. Open the desk to check files 4 and 5: it shows a notice when file 5 is missing.

### 4. Google Cloud

1. **APIs & Services → Library:** enable the **Gmail API**.
2. **Google Auth Platform → Audience:** user type **External**. Add your Gmail as a **Test user**.
3. **Data Access:** add the scopes `https://www.googleapis.com/auth/gmail.send` and `https://www.googleapis.com/auth/gmail.metadata`.
4. **Clients → your Web client → Authorized redirect URIs:** add
   - `http://localhost:3001/api/auth/callback`

> In **Testing** mode, Google ends the Gmail connection after 7 days. For long-term use, click **Publish app** on the Audience page. Google then shows an "unverified app" warning, which is fine for a personal tool.

### 5. Run

```powershell
npm run dev
```

Open http://localhost:3001, and click **Continue with Google**. This one step signs you in and connects your Gmail. Tick the Gmail boxes on the Google page. While the dashboard is open, it also moves the send queue. If Google ends the connection, approved emails wait. Click **Connect Gmail again**.

**Optional, local only: Scrapling.** It reads most site pages for free and gets past sites that block Firecrawl.

```powershell
pip install "scrapling[fetchers,rag]"
scrapling install
```

Set `SCRAPLING_DISABLED=1` to turn it off, or `SCRAPLING_BIN` to point at the CLI. On Vercel it is always off.

**Optional, local only: Agent Reach.** The web lead search (`search_web`) needs the `agent-reach` command on your PATH. Without it, the other tools still work.

---

## ☁️ Deploy to Vercel

1. Import this repository in **Vercel**.
2. Add every variable from `.env.local` under **Settings → Environment Variables**. Set `APP_URL` to your production URL, for example `https://outreach-agent.vercel.app`.
3. Deploy.
4. In Google Cloud, add the production redirect URI: `<APP_URL>/api/auth/callback`.
5. Open the app, sign in, and connect Gmail.
6. Start the queue timer: in `supabase/cron.sql`, replace `YOUR_APP_URL` and `YOUR_CRON_SECRET`, then run it in the Supabase SQL Editor.

> The `/.well-known/*` metadata reads `APP_URL` at build time. Redeploy after you change it.

---

## 🔌 Connect Claude

### Anywhere: custom connector (after deploy)

1. In Claude, open **Settings → Connectors → Add custom connector**.
2. Name: `Outreach Agent`. URL: `https://<your-app>/api/mcp`.
3. Claude registers itself and opens your consent page. Sign in and click **Allow**.

The connector then works in claude.ai, Claude Desktop, and the Claude mobile app.

### This computer: Claude Code

Start Claude Code in the project folder. It reads `.mcp.json` and runs the local stdio server (`npx tsx mcp/server.mts`).

### In the app: the chat page

Open **http://localhost:3001**. The chat is along the bottom of the desk. Write what you want: "find 10 recruiting agencies in Manchester", "scan them", "draft emails". Claude answers in the page, and each tool result shows as a card: lead tables, problem cards, and draft previews. Chats are saved, and each chat continues the same Claude Code session.

How it works:
- `/api/chat` runs one Claude Code turn with the **Claude Agent SDK**, on this computer, with your own Claude login. The app has no API key.
- Claude gets **only** the 21 outreach tools (an in-process MCP server). Built-in tools are off: no files, no shell, no web. Two outreach tools, `search_web` and `read_page`, read public web pages. User settings and plugins are not loaded.
- The answer streams to the browser as NDJSON. **Stop** ends the run.
- Threads and messages are in `chat_threads` and `chat_messages` (migration 004).
- On Vercel the chat is off (there is no Claude Code login there). Use the connector or run the app locally.

Before the first use, run `supabase/migrations/004_chat.sql`, and sign in to Claude Code once (`claude` in a terminal). Test: `npx tsx scripts/test-chat.mts`.

### Example prompts

> Use Outreach Agent: find 10 founders of small AI startups in Bengaluru, find their emails, research each company, and draft internship emails.

> List my drafted leads and shorten any email over 130 words.

---

## 🔐 Security model

| Risk | Protection |
|---|---|
| Someone else opens the dashboard | Google sign-in, limited to `OWNER_EMAIL`; HMAC-signed `httpOnly` cookie; `proxy.ts` protects every route that is not public |
| An AI sends email without you | No send or approve tool exists. `approved` can only be set by the signed-in owner through the dashboard API |
| A stolen connector URL | `/api/mcp` needs a Bearer token. Tokens come only after you approve on the consent page |
| Code interception | PKCE S256 is required; codes expire in 5 minutes and work once |
| Token theft from the database | Tokens and codes are stored as SHA-256 hashes; access tokens last 1 hour; refresh tokens rotate |
| Open redirect | Redirect URIs must be registered and must be `https` (or `localhost`); login only returns to same-site paths |
| Cross-site form post on consent | `SameSite=Lax` session cookie |
| Gmail account damage | `gmail.send` and `gmail.metadata` only (no email text is read); daily cap; 45–90 s spacing; atomic claims stop double sends; office-hours window; stop on a high bounce rate |
| Database exposure | RLS is on with no policies; only the server uses the service-role key |
| Prompt injection from scraped pages | The evidence pack is marked as data; Scrapling uses `--ai-targeted` (drops hidden text); a problem card needs quotes that really exist in the source |
| The chat does something you did not want | The chat session has only the outreach tools (no files or shell; web access is only `search_web` and `read_page`, which refuse local addresses), no approve or send tool, and loads no user settings or plugins. API keys and app secrets are removed from the Claude Code process environment |
| Invented evidence | `save_problems` rejects any quote that is not word for word in the saved source (at least 3 words, no "...") |
| Cron abuse | `/api/queue/tick` needs `CRON_SECRET` (timing-safe compare) or the owner session |

---

## 🧪 Testing

```powershell
npx tsx scripts/check-mcp.mts                         # local MCP server starts, lists tools
npx tsx scripts/call-tool.mts list_leads '{"limit":5}' # call any tool
npx tsx scripts/test-oauth.mts http://localhost:3001  # full connector flow
npm run lint
npm run build
```

`test-oauth.mts` checks 13 things: client registration, a rejected non-https redirect, consent that needs the owner, the code, a wrong PKCE verifier, the token exchange, single-use codes, MCP `initialize`, `tools/list` (the key tools exist and no tool can approve or send), a tool call, a fake token, refresh, and refresh-token rotation.

**Tested end to end:** a real run found 3 founders, verified 3 work emails, summarized 3 websites, saved 3 drafts, and sent all 3 after approval (88–98 seconds apart, with no bounces).

**Problem-first run:** 6 recruiting-agency founders found, 4 emails verified, 4 businesses scanned (1 site was down and was skipped), 3 problem cards with checked quotes, 3 drafts that pass the style checks, and 1 free sample page.

---

## 💸 Costs

- **Vercel and Supabase:** free plans are enough for one user.
- **Firecrawl:** about 5 credits per person found and 10–30 per verified email. Misses are free. A business scan costs about 2–10 credits (Scrapling reads most pages for free), plus 20 per job post found and 20 for Maps reviews.
- **Claude:** your existing Claude plan. The app has no model API costs.

---

## 🗺️ Roadmap

- [x] Follow-up sequence, in the same thread
- [x] Daily desk: live lead sheet with the chat, activity and undo, calendar, deals, templates
- [x] Reply detection (marks leads as replied automatically)
- [x] Problem-first emails with checked evidence
- [x] In-app chat
- [ ] A daily "autopilot" (find and draft every morning)
- [ ] Campaign editor in the dashboard
- [x] Analytics: reply rate per campaign, problem category, and confidence
- [ ] Multi-user mode with Supabase Auth

---

## 👤 Author

**Mayank Malik**, B.Tech CSE at UPES. I build AI products end to end: full stack apps, AI agents, and the systems around them.

- GitHub: [@mayankmalik263](https://github.com/mayankmalik263)

<div align="center">
<sub>Built with Next.js, Supabase, Firecrawl, the Gmail API, and Claude (through MCP).</sub>
</div>
