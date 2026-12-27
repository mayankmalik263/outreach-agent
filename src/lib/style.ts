// Draft checks for save_draft and save_followup. Errors block the save. Warnings go back to Claude.
import type { Problem } from "./db";
import { normalize } from "./problems";

export const SALES_CAMPAIGNS = ["ai-automation", "crm-sales"] as const;
export const isSales = (campaign: string) => (SALES_CAMPAIGNS as readonly string[]).includes(campaign);

export const BANNED = [
  "i hope this email finds you well",
  "i hope this finds you well",
  "i hope you are doing well",
  "i came across",
  "i was impressed by",
  "i was impressed with",
  "streamline",
  "leverage",
  "game-changer",
  "game changer",
  "cutting-edge",
  "cutting edge",
  "revolutionize",
  "revolutionise",
  "synergy",
  "quick question",
  "touch base",
  "reach out",
  "in today's fast-paced world",
  "fast-paced",
  "seamless",
  "unlock",
  "elevate",
  "empower",
  "delve",
  "supercharge",
  "transformative",
  "i'd love to",
  "just following up",
  "just checking in",
  "circling back",
];

const OPT_OUT = /reply\s+["'“]?no["'”]?|not relevant|won'?t email (you )?again|will not email (you )?again|unsubscribe|let me know if you'?d rather not/i;
const LINK = /\bhttps?:\/\/\S+|\bwww\.\S+|\b[a-z0-9-]+\.(?:com|in|io|ai|co|app|dev|net|org)(?:\/\S*)?/gi;

export type Check = { errors: string[]; warnings: string[]; words: number };

export function countWords(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

// True when the body uses at least 3 words in a row from one of the evidence quotes.
export function usesEvidence(body: string, problem: Problem): boolean {
  const b = normalize(body);
  return problem.evidence.some((e) => {
    const words = normalize(e.quote).replace(/[^a-z0-9' ]/g, " ").split(/\s+/).filter(Boolean);
    for (let i = 0; i + 3 <= words.length; i++) {
      if (b.includes(words.slice(i, i + 3).join(" "))) return true;
    }
    return false;
  });
}

// Errors that must never leave the app. save_draft uses them, and so does the gate at send time (gate.ts).
export function hardErrors(input: { sales: boolean; body: string; subject: string; followup?: boolean }): string[] {
  const { sales, body, subject, followup } = input;
  const errors: string[] = [];
  if (/\[[^\]]+\]|\{[^}]+\}/.test(`${subject}\n${body}`)) errors.push("There is a placeholder like [name] or {company}. Fill it in.");
  if (sales) {
    if (!followup && !OPT_OUT.test(body)) errors.push(`Add the opt-out line: "If this is not relevant, reply 'no' and I will not email again."`);
    const links = body.replace(/\S+@\S+/g, " ").match(LINK) ?? [];
    if (links.length > 1) errors.push(`${links.length} links found. Use 1 link at most.`);
  }
  return errors;
}

export function checkDraft(input: { campaign: string; subject: string; body: string; problem: Problem | null }): Check {
  const { campaign, subject, body, problem } = input;
  const errors = hardErrors({ sales: isSales(campaign), body, subject });
  const warnings: string[] = [];
  const words = countWords(body);
  const text = `${subject}\n${body}`.toLowerCase();
  const sales = isSales(campaign);

  for (const phrase of BANNED) if (text.includes(phrase)) warnings.push(`Banned phrase: "${phrase}". Say it in plain words.`);
  if ((body.match(/—/g) ?? []).length > 1) warnings.push("More than one em dash (—). Use short sentences instead.");

  if (sales) {
    if (!problem) errors.push("No chosen problem card. Run scan_business and save_problems first.");
    if (words < 60 || words > 130) warnings.push(`${words} words. Aim for 60–120.`);
    if (subject !== subject.toLowerCase()) warnings.push("Write the subject in lower case.");
    if (countWords(subject) > 7) warnings.push("Subject has more than 7 words.");
    if (problem && !usesEvidence(body, problem)) {
      warnings.push("The email does not use the evidence. Name what you saw (3+ words from a quote) in the first lines.");
    }
    if (problem?.confidence === "low" && !/\?/.test(body.split("\n").slice(0, 6).join(" "))) {
      warnings.push("Confidence is low. Ask about the problem as a question; do not state it as a fact.");
    }
  } else if (words > 160) {
    warnings.push(`${words} words. The rules ask for 80–130.`);
  }
  return { errors, warnings, words };
}

export function checkFollowup(body: string): Check {
  const errors: string[] = [];
  const warnings: string[] = [];
  const words = countWords(body);
  const text = body.toLowerCase();
  for (const phrase of BANNED) if (text.includes(phrase)) warnings.push(`Banned phrase: "${phrase}".`);
  if (words > 90) warnings.push(`${words} words. A follow-up should be 30–80 words.`);
  if (words < 15) errors.push("The follow-up is too short to be useful.");
  if (!OPT_OUT.test(body)) warnings.push("Repeat the opt-out line in short form.");
  if (/\[[^\]]+\]|\{[^}]+\}/.test(body)) errors.push("The body has a placeholder like [name]. Fill it in.");
  return { errors, warnings, words };
}
