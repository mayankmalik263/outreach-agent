// CSV for Excel: export of the lead sheet, and import of a file or of cells pasted from Excel or Google Sheets.

// Text from other websites can start with "=". Excel would run it as a formula, so it gets a ' in front.
const guard = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

export function toCsv(rows: string[][]): string {
  return `\uFEFF${rows.map((r) => r.map((v) => `"${guard(v).replaceAll('"', '""')}"`).join(",")).join("\r\n")}`;
}

export function parseCsv(text: string): string[][] {
  const t = text.replace(/^\uFEFF/, "");
  const head = t.split(/\r?\n/, 1)[0];
  const sep = head.includes("\t") ? "\t" : head.split(";").length > head.split(",").length ? ";" : ",";
  const rows: string[][] = [[""]];
  let quoted = false;
  for (let i = 0; i < t.length; i++) {
    const row = rows[rows.length - 1];
    const c = t[i];
    if (quoted) {
      if (c === '"' && t[i + 1] === '"') row[row.length - 1] += t[++i];
      else if (c === '"') quoted = false;
      else row[row.length - 1] += c;
    } else if (c === '"' && !row[row.length - 1].trim()) {
      quoted = true;
      row[row.length - 1] = "";
    } else if (c === sep) row.push("");
    else if (c === "\n") rows.push([""]);
    else if (c !== "\r") row[row.length - 1] += c;
  }
  return rows.map((r) => r.map((v) => v.trim().replace(/^'(?=[=+\-@])/, ""))).filter((r) => r.some(Boolean));
}

export type ImportRow = { company: string; name: string; title: string; place: string; email: string; website: string; tags: string; notes: string };
const HEADS: Record<keyof ImportRow, RegExp> = {
  company: /^(company|business|organi[sz]ation|company name|business name)$/i,
  name: /^(person|name|full name|contact|contact name|owner)$/i,
  title: /^(title|job title|role|position)$/i,
  place: /^(place|location|city|address)$/i,
  email: /^(e-?mail|email address|work email)$/i,
  website: /^(website|domain|url|site|web)$/i,
  tags: /^(tags?|labels?)$/i,
  notes: /^(notes?|comments?)$/i,
};
const ORDER: (keyof ImportRow)[] = ["company", "name", "place", "email", "website"];

// With a header row, the columns can be in any order. Without one: company, person, place, email, website.
export function toImportRows(cells: string[][]): ImportRow[] {
  if (!cells.length) return [];
  const map = new Map<keyof ImportRow, number>();
  cells[0].forEach((h, i) => {
    const key = (Object.keys(HEADS) as (keyof ImportRow)[]).find((k) => HEADS[k].test(h) && !map.has(k));
    if (key) map.set(key, i);
  });
  const hasHead = map.size >= 2 || (map.size === 1 && cells[0].length === 1);
  if (!hasHead) {
    map.clear();
    ORDER.forEach((k, i) => map.set(k, i));
  }
  const get = (r: string[], k: keyof ImportRow) => (map.has(k) ? r[map.get(k)!] ?? "" : "");
  return cells
    .slice(hasHead ? 1 : 0)
    .map((r) => ({
      company: get(r, "company").slice(0, 200), name: get(r, "name").slice(0, 200), title: get(r, "title").slice(0, 200), place: get(r, "place").slice(0, 200),
      email: get(r, "email").slice(0, 200), website: get(r, "website").slice(0, 300), tags: get(r, "tags").slice(0, 400), notes: get(r, "notes").slice(0, 2000),
    }))
    .filter((r) => r.company || r.name || r.email);
}
