// A small Markdown renderer for sample pages. It builds React elements (no raw HTML),
// so text from a sample can never run scripts. Supports: # headings, - and 1. lists,
// | tables |, **bold**, `code`, [links](https://...), and paragraphs.
import type { ReactNode } from "react";

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) out.push(<strong key={`${key}-${i++}`}>{m[1]}</strong>);
    else if (m[2]) out.push(<code key={`${key}-${i++}`} className="rounded-md bg-tint px-1.5 text-[0.9em]">{m[2]}</code>);
    else out.push(<a key={`${key}-${i++}`} href={m[4]} className="underline" rel="noreferrer nofollow" target="_blank">{m[3]}</a>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

const LIST = /^\s*([-*]|\d+\.)\s+/;

type ListItem = { text: string; ordered: boolean; num: number; children: ListItem[] };

function renderList(items: ListItem[], key: string, top: boolean): ReactNode {
  const ordered = items[0]?.ordered ?? false;
  const lis = items.map((it, j) => (
    <li key={j}>
      {inline(it.text, `${key}l${j}`)}
      {it.children.length > 0 && renderList(it.children, `${key}l${j}c`, false)}
    </li>
  ));
  const cls = `${top ? "mt-3" : "mt-1"} space-y-1 pl-6 ${ordered ? "list-decimal" : "list-disc"}`;
  return ordered ? (
    <ol key={key} className={cls} start={items[0].num !== 1 ? items[0].num : undefined}>
      {lis}
    </ol>
  ) : (
    <ul key={key} className={cls}>
      {lis}
    </ul>
  );
}

export function Markdown({ source }: { source: string }) {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let k = 0;
  while (i < lines.length) {
    const line = lines[i];
    const key = `b${k++}`;
    if (!line.trim()) {
      i++;
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) {
      const level = h[1].length;
      const cls = level === 1 ? "mt-8 text-2xl font-semibold" : level === 2 ? "mt-7 text-xl font-semibold" : "mt-5 font-semibold";
      blocks.push(level === 1 ? <h1 key={key} className={cls}>{inline(h[2], key)}</h1> : level === 2 ? <h2 key={key} className={cls}>{inline(h[2], key)}</h2> : <h3 key={key} className={cls}>{inline(h[2], key)}</h3>);
      i++;
      continue;
    }
    if (/^\s*\|/.test(line)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) {
        if (!/^\s*\|[\s:|-]+\|\s*$/.test(lines[i])) rows.push(cells(lines[i]));
        i++;
      }
      const [head, ...body] = rows;
      blocks.push(
        <div key={key} className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr>{head.map((c, j) => <th key={j} className="border-b border-line px-2 py-1.5 text-left font-semibold">{inline(c, `${key}h${j}`)}</th>)}</tr>
            </thead>
            <tbody>
              {body.map((r, ri) => (
                <tr key={ri}>{r.map((c, j) => <td key={j} className="border-b border-line-soft px-2 py-1.5 align-top">{inline(c, `${key}r${ri}c${j}`)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (LIST.test(line)) {
      // Lists can nest (indented items) and can have blank lines between items.
      const root: ListItem[] = [];
      const stack: { indent: number; items: ListItem[] }[] = [];
      while (i < lines.length) {
        const cur = lines[i];
        if (!cur.trim()) {
          // A blank line ends the list unless the next line is a list item or indented text.
          let j = i + 1;
          while (j < lines.length && !lines[j].trim()) j++;
          if (j < lines.length && (LIST.test(lines[j]) || /^\s{2,}\S/.test(lines[j]))) {
            i = j;
            continue;
          }
          break;
        }
        const m = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(cur);
        if (!m) {
          // Indented text under an item belongs to that item.
          if (/^\s{2,}\S/.test(cur) && stack.length) {
            const last = stack[stack.length - 1].items.at(-1);
            if (last) last.text += ` ${cur.trim()}`;
            i++;
            continue;
          }
          break;
        }
        const indent = m[1].replace(/\t/g, "    ").length;
        const item: ListItem = { text: m[3], ordered: /\d/.test(m[2]), num: parseInt(m[2], 10) || 1, children: [] };
        if (!stack.length) {
          stack.push({ indent, items: root });
          root.push(item);
        } else if (indent > stack[stack.length - 1].indent + 1 && stack[stack.length - 1].items.length) {
          const parent = stack[stack.length - 1].items.at(-1)!;
          stack.push({ indent, items: parent.children });
          parent.children.push(item);
        } else {
          while (stack.length > 1 && indent < stack[stack.length - 1].indent) stack.pop();
          stack[stack.length - 1].items.push(item);
        }
        i++;
      }
      blocks.push(renderList(root, key, true));
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s|\s*\|)/.test(lines[i]) && !LIST.test(lines[i])) {
      para.push(lines[i].trim());
      i++;
    }
    blocks.push(<p key={key} className="mt-3 leading-relaxed">{inline(para.join(" "), key)}</p>);
  }
  return <>{blocks}</>;
}
