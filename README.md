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
[![Gmail API](https://img.shields.io/badge/Gmail%20API-send%20only-EA4335?logo=gmail&logoColor=white)](https://developers.google.com/gmail/api)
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

I use it for internship outreach to startup founders. It is built so that a new campaign (for example, selling a CRM to small businesses) is just a new Markdown file.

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
│  3. research_company  Reads the company website, saves a short summary     │
│  4. get_writing_brief Your facts, your core pitch, the rules, the campaign │
│  5. save_draft        Saves the personal email for your review             │
└───────────────────────────────────────────────────────────────────────────┘
            │
            ▼
Dashboard  ─►  you read, edit, and click  "Approve & send"
            │
            ▼
Send queue ─►  1 email every 45–90 s, max 20 per day  ─►  Gmail API (your account)
```

Claude **cannot** approve or send. The MCP tools stop at `save_draft`. Only the signed-in owner can approve an email in the dashboard.

---

## ✨ Features

| | Feature | Details |
|---|---|---|
| 🔎 | **Plain-language lead search** | "Founders of small AI startups in Bengaluru" goes straight to Village people search. Apollo people search is the automatic fallback. |
| 📧 | **Verified email waterfall** | Cheapest provider first: QuickEnrich, then Enrow, then Apollo match. Free-mail addresses and addresses on another company's domain are rejected. |
| 🧠 | **Real personalization** | Each company website is summarized, and each email must use one true fact from it. |
| 🗂️ | **Campaigns as Markdown** | `config/profile.md` (your facts and core pitch), `config/rules.md`, and `config/campaigns/*.md`. Claude reads them before it writes. |
| ✅ | **One-click approve & send** | The email goes out within about a minute. "Cancel send" stops it before it goes. |
| 🛡️ | **Account-safe sending** | Daily cap (default 20), 45–90 s spacing, atomic claim (no double sends), duplicate checks, "Do not contact" list. |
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
        D[Dashboard<br/>+ /api/leads]
        Q["/api/queue/tick"]
        T[mcp-tools.ts<br/>6 tools]
    end

    subgraph Data
        SB[(Supabase Postgres<br/>leads · campaigns<br/>oauth · app_state)]
        CRON[pg_cron<br/>every minute]
    end

    FC[Firecrawl Alexandria<br/>Village · Apollo<br/>QuickEnrich · Enrow]
    GM[Gmail API<br/>gmail.send]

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
    participant API as /api/leads/[id]
    participant DB as Supabase
    participant Q as processQueue()
    participant G as Gmail API

    You->>Dash: Approve & send
    Dash->>API: PATCH status=approved
    API->>DB: set approved, approved_at
    API-->>Dash: 200 (UI updates)
    API->>Q: after(): try the queue now
    Q->>DB: claim_next_lead(cap, tz)
    Note over DB: atomic: checks spacing + daily cap,<br/>locks one lead, sets "sending"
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
| Styling | **Tailwind CSS 4** | Fast, clean UI with light and dark mode |
| Database | **Supabase Postgres** | Row Level Security on, service-role key on the server only, `pg_cron` + `pg_net` for the queue timer |
| AI agent | **Claude** through the **Model Context Protocol** (`@modelcontextprotocol/sdk`) | No model API key in the app: Claude is the agent |
| Lead data | **Firecrawl Alexandria** (`/v2/scrape` with `alexandria`) | One key for Village, Apollo, QuickEnrich, Enrow, and website summaries |
| Email | **Gmail API** with Google OAuth | Mail goes from your real account; the only Gmail scope is `gmail.send` |
| Validation | **Zod** | Tool inputs and API bodies |
| Hosting | **Vercel** + **Supabase** | Both free plans are enough |

---

## 🔧 MCP tools

| Tool | What it does | Cost (Firecrawl credits) |
|---|---|---|
| `get_writing_brief` | Returns your profile, the required core pitch, the sending rules, and the campaign's email structure. Claude reads it first. | free |
| `find_leads` | Searches people from a plain-language prompt and saves new leads. Skips duplicates and "do not contact". | ~5 per person |
| `find_emails` | Finds a verified work email for each lead (waterfall, stops at the first hit). | ~10–30 per email found; misses are free |
| `research_company` | Summarizes the company website. If the site is down, the lead is skipped. | ~1 |
| `save_draft` | Saves the subject and body for your review. Warns when the email is too long. | free |
| `list_leads` | Lists leads by campaign and status, with today's count, the cap, and the queue size. | free |

There is deliberately **no** approve or send tool.

---

## 📁 Project structure

```text
outreach-agent/
├── config/                     # What Claude reads before it writes
│   ├── profile.md              #   your facts, proof points, required core pitch
│   ├── rules.md                #   sending and content rules
│   └── campaigns/              #   one Markdown file per campaign
├── mcp/server.mts              # Local stdio MCP server (Claude Code / Desktop)
├── scripts/
│   ├── check-mcp.mts           # Starts the MCP server and lists its tools
│   ├── call-tool.mts           # Calls one tool on a fresh server
│   └── test-oauth.mts          # End-to-end connector test (13 checks)
├── supabase/
│   ├── schema.sql              # Tables: campaigns, leads, gmail_accounts
│   ├── migrations/002_deploy.sql  # Queue (claim_next_lead) + OAuth tables
│   └── cron.sql                # pg_cron job that calls the queue every minute
└── src/
    ├── proxy.ts                # Owner-only route protection
    ├── app/
    │   ├── dashboard.tsx       # Review, edit, approve
    │   ├── login/              # Sign in with Google
    │   ├── oauth/authorize/    # Consent page for the Claude connector
    │   └── api/
    │       ├── mcp/            # Remote MCP endpoint (Bearer token)
    │       ├── oauth/          # register · token · authorize
    │       ├── well-known/     # OAuth discovery (served at /.well-known/*)
    │       ├── auth/           # owner sign-in, callback, sign-out
    │       ├── google/         # connect Gmail
    │       ├── queue/tick/     # sends at most one approved email
    │       ├── leads/[id]/     # edit, approve, skip, do not contact
    │       └── state/          # dashboard data
    └── lib/
        ├── mcp-tools.ts        # The 6 tools (shared by both MCP transports)
        ├── leads.ts            # Search, email waterfall, research
        ├── firecrawl.ts        # Firecrawl REST client
        ├── gmail.ts            # Google OAuth + Gmail send
        ├── sender.ts           # Queue, daily cap, time zone
        ├── oauth.ts            # OAuth 2.1 server logic
        ├── session.ts          # Signed owner session cookie
        ├── brief.ts · db.ts · env.ts
```

---

## 🚀 Setup

### Prerequisites

- Node.js 20+ and npm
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
| `SENDER_NAME`, `DAILY_CAP` | Your display name, and the daily limit (default 20, max 50) |

Make each secret with:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

### 3. Database

In the Supabase **SQL Editor**, run these files in this order:

1. `supabase/schema.sql`
2. `supabase/migrations/002_deploy.sql`

### 4. Google Cloud

1. **APIs & Services → Library:** enable the **Gmail API**.
2. **Google Auth Platform → Audience:** user type **External**. Add your Gmail as a **Test user**.
3. **Data Access:** add the scope `https://www.googleapis.com/auth/gmail.send`.
4. **Clients → your Web client → Authorized redirect URIs:** add
   - `http://localhost:3001/api/auth/callback`
   - `http://localhost:3001/api/google/callback`

> In **Testing** mode, Google ends the Gmail connection after 7 days. For long-term use, click **Publish app** on the Audience page. Google then shows an "unverified app" warning, which is fine for a personal tool.

### 5. Run

```powershell
npm run dev
```

Open http://localhost:3001, sign in with Google, and click **Connect Gmail**. While the dashboard is open, it also moves the send queue.

---

## ☁️ Deploy to Vercel

1. Import this repository in **Vercel**.
2. Add every variable from `.env.local` under **Settings → Environment Variables**. Set `APP_URL` to your production URL, for example `https://outreach-agent.vercel.app`.
3. Deploy.
4. In Google Cloud, add the production redirect URIs: `<APP_URL>/api/auth/callback` and `<APP_URL>/api/google/callback`.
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
| Gmail account damage | `gmail.send` scope only; daily cap; 45–90 s spacing; atomic `claim_next_lead` stops double sends |
| Database exposure | RLS is on with no policies; only the server uses the service-role key |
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

`test-oauth.mts` checks 13 things: client registration, a rejected non-https redirect, consent that needs the owner, the code, a wrong PKCE verifier, the token exchange, single-use codes, MCP `initialize`, `tools/list`, a tool call, a fake token, refresh, and refresh-token rotation.

**Tested end to end:** a real run found 3 founders, verified 3 work emails, summarized 3 websites, saved 3 drafts, and sent all 3 after approval (88–98 seconds apart, with no bounces).

---

## 💸 Costs

- **Vercel and Supabase:** free plans are enough for one user.
- **Firecrawl:** about 5 credits per person found and 10–30 per verified email. Misses are free.
- **Claude:** your existing Claude plan. The app has no model API costs.

---

## 🗺️ Roadmap

- [ ] Automatic follow-up after 5 working days, in the same thread
- [ ] Reply detection (marks leads as replied automatically)
- [ ] In-app chat and a daily "autopilot" (find and draft every morning)
- [ ] Campaign editor in the dashboard
- [ ] Analytics: reply rate per campaign and per hook
- [ ] Multi-user mode with Supabase Auth

---

## 👤 Author

**Mayank Malik**, B.Tech CSE at UPES. I build AI products end to end: full stack apps, AI agents, and the systems around them.

- GitHub: [@mayankmalik263](https://github.com/mayankmalik263)

<div align="center">
<sub>Built with Next.js, Supabase, Firecrawl, the Gmail API, and Claude (through MCP).</sub>
</div>
