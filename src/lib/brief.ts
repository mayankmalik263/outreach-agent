import { readFile } from "node:fs/promises";
import path from "node:path";

const CONFIG = path.join(process.cwd(), "config");

// Everything Claude needs to write an email: your facts, the rules, and the campaign plan.
export async function writingBrief(campaign: string): Promise<string> {
  if (!/^[a-z0-9-]+$/.test(campaign)) throw new Error("Invalid campaign name.");
  const [profile, rules, plan] = await Promise.all([
    readFile(path.join(CONFIG, "profile.md"), "utf8"),
    readFile(path.join(CONFIG, "rules.md"), "utf8"),
    readFile(path.join(CONFIG, "campaigns", `${campaign}.md`), "utf8"),
  ]);
  return [profile, rules, plan].join("\n\n---\n\n");
}
