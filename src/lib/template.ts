// Email templates. Fields: {first_name} {company} {task} {quote}. Safe to use in the browser.
export type TemplateValues = { first_name: string; company: string; task: string; quote: string };

export function fillTemplate(text: string, v: TemplateValues): { text: string; missing: string[] } {
  const missing: string[] = [];
  const out = text.replace(/\{(first_name|company|task|quote)\}/g, (m, k: keyof TemplateValues) => {
    if (!v[k]) missing.push(k);
    return v[k] || m;
  });
  return { text: out, missing };
}
