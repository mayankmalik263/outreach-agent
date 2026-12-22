import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const CONFIG = path.join(process.cwd(), "config");

async function folder(name: string): Promise<string[]> {
  const dir = path.join(CONFIG, name);
  const files = (await readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith(".md")).sort();
  return Promise.all(files.map((f) => readFile(path.join(dir, f), "utf8")));
}

// Everything Claude needs to write an email: your facts, the rules, the campaign plan,
// and for sales campaigns the niche playbooks and example emails.
export async function writingBrief(campaign: string): Promise<string> {
  if (!/^[a-z0-9-]+$/.test(campaign)) throw new Error("Invalid campaign name.");
  const [profile, rules, plan] = await Promise.all([
    readFile(path.join(CONFIG, "profile.md"), "utf8"),
    readFile(path.join(CONFIG, "rules.md"), "utf8"),
    readFile(path.join(CONFIG, "campaigns", `${campaign}.md`), "utf8"),
  ]);
  const parts = [profile, rules, plan];
  if (/^##\s*Uses playbooks/im.test(plan)) {
    parts.push(...(await folder("playbooks")), ...(await folder("examples")));
  }
  return parts.join("\n\n---\n\n");
}
