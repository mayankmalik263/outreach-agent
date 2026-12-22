# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary user:** Mayank Malik, the only operator (single owner, Google sign-in). He is a student founder who sells small AI systems to small businesses and also looks for internships. He works in short daily sessions: ask Claude for leads, read the evidence, review about 10 drafts, approve.
- **Second audience:** recruiters and possible clients who see the app in Mayank's portfolio and on GitHub. They do not use it; they judge it from screenshots, a demo, or the README.

## Product Purpose

Outreach Agent finds small businesses, finds one repeated manual task in each business with public evidence, and writes a short personal cold email about that task. Claude does the research and writing through MCP tools. Mayank checks the evidence and approves each email; the app sends it from his Gmail with safe spacing and a daily cap of 10.

Success: about 10 good drafts per day, few big edits, and a known reply rate per problem category after about 100 emails.

## Positioning

Problem-first outreach with proof. Each email names one repeated task of that business, and every quote in a problem card is checked against the saved source by the server, so Claude cannot invent evidence. The AI never sends: a human approves every email.

## Operating Context

- **Workspace:** chat and review queue together. Mayank talks to Claude in the in-app chat (Claude Code on his laptop, his own Claude login) and reviews drafts in the same workspace.
- **Devices:** laptop for chat and daily batches; phone for quick draft review and approval.
- **Daily ritual:** status → replies → follow-ups → find leads → find emails → scan → problem cards → drafts → review → approve. A send queue sends one email every 45–90 s.
- **Tools around it:** Gmail (sending, reply check), Supabase, Firecrawl credits (limited, about 1,000 per month), Claude Code.

## Capabilities and Constraints

- Lead search, verified email waterfall, business scan (pages, tool fingerprints, job posts, Maps reviews), problem cards with quote check, draft style checks, follow-ups in the same Gmail thread, reply check (headers only), free sample pages at `/s/<slug>`, stats by category and confidence, in-app chat with tool result cards.
- Lead statuses: new, no_email, ready, drafted, approved, sending, sent, replied, skipped, do_not_contact, failed. Problem confidence: high, medium, low.
- Only the owner can approve or send, in the dashboard. No tool and no chat message can approve or send.
- The chat works only locally (needs Claude Code login). Deployed on Vercel, the chat is off.
- Stack: Next.js 16 (App Router, Cache Components), React 19, Tailwind 4, Supabase.
- Sample pages at `/s/<slug>` are public and seen by the business owners who get the email.

## Brand Commitments

- Name: "Outreach Agent".
- Voice: plain, short, simple English (Simplified Technical English at about 80%). No hype words.
- No logo or brand assets exist yet.

## Evidence on Hand

- Real app with real data in Supabase (leads, problem cards, drafts, stats). Screenshots can come from the running app on localhost:3001.
- Do not invent testimonials, clients, revenue, or results.
- Lead names and emails are private. Use made-up names in any public mockup or screenshot.

## Product Principles

1. **Proof before prose.** Evidence (quotes, sources) is visible next to every claim and every draft.
2. **The human approves.** Approval is a deliberate, clear act; the AI only prepares.
3. **One task per email.** The interface keeps the focus on one problem per lead.
4. **Daily and calm.** The app supports a short daily session of about 10 drafts, not endless volume.
5. **Show the machine working.** Tool calls, costs, and checks are visible, not hidden.

## Accessibility & Inclusion

No product-specific requirement given. Follow WCAG 2.2 AA as the default; approval and destructive actions need clear labels and keyboard access.
