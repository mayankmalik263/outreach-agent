# Campaign: ai-automation

**Goal:** Sell a small AI system that removes ONE repeatable manual task from a small business.
**Ask:** "Should I send it?" (the free sample), then a 15-minute call.
**Daily cap:** 10 emails per day (first emails and follow-ups together).

## Offer

Do not write a price in the first email. Mayank keeps the offer details outside this repo and writes them himself when the owner replies.

## Uses playbooks

Read the playbook for the lead's niche (below this file). A playbook tells you **where to look**. It is never the evidence.

## Target segments (in order)

| # | Segment | find_leads prompt example |
|---|---|---|
| 1 | Boutique recruitment agencies, 1–10 people | "founders or directors of recruitment agencies with 1-10 employees in Manchester, UK" |
| 2 | Local service businesses: clinics, coaching institutes, salons, physiotherapy | "owners of dental clinics in Pune with 5-30 employees" (use `reviews: true` in scan_business) |
| 3 | Small agencies: marketing, design, real estate brokers | "founders of small real estate agencies in Dubai with 3-20 employees" |

Skip companies with more than 50 people. They have IT teams and long buying cycles.

## The workflow for each lead

1. `find_emails`. No email → stop. Do not scan.
2. `scan_business` (jobs: 3; reviews: true only for local businesses).
3. Read the evidence pack. Find 1–3 repeatable manual tasks (see the definition in `rules.md`).
4. `save_problems` with exact quotes. No real evidence → `skip_lead` with the reason.
5. `save_draft` about the chosen problem.
6. Optional: `save_sample` when the sample is quick to make from public data (for example, a scorecard for one of their public job posts).

## Email structure (60–120 words, plain text)

1. **Subject:** lower case, 3–6 words, names the task. Example: `cv formatting at brightpath`
2. **Evidence line:** what you saw and where, so the owner can check it in 10 seconds. "Your careers page asks candidates to email CVs to jobs@brightpath.example, and you list 12 open roles."
3. **Cost line:** a question when you are not sure. "If each CV goes into the client template by hand, is that about 20 minutes each?"
4. **Fix line:** concrete and small. "I build a small tool: drop in a CV, get the client-ready version in your template in 30 seconds."
5. **Sample line:** "I can show it on a made-up CV in your template, so you see the output first." (Samples use the business's own public pages or made-up data. Never a real person's profile.)
6. **Core pitch** (short form, from `profile.md`).
7. **Proof:** one line from `profile.md`.
8. **Ask:** a yes/no question. "Should I send it?"
9. **Opt-out line:** "If this is not relevant, reply 'no' and I will not email again."
10. **Sign-off:** "Mayank Malik" and one link at most.

## Two self-checks before save_draft

1. **Swap test:** replace the company name with another company in the same niche. If the email still makes sense, it is too generic. Rewrite it.
2. **Owner test:** can the owner check the evidence line in 10 seconds? If not, make it more specific.

## Follow-up (4 working days later, same thread, 30–80 words)

Add ONE new thing: the free sample link (`save_sample`), a second piece of evidence, or a 2-line example of the output. Example:

> Hi Sarah, I made the sample anyway: your "Senior Payroll Officer" post, turned into a weighted interview scorecard. It took the tool 40 seconds: https://... If it is useful, I can set it up for all your roles. If not, reply "no" and I will stop. — Mayank
