// Splits a transcript line into plain text and http(s) links so links can render as preview chips.
export type Part = { text: string } | { url: string; host: string; path: string };

const URL_RE = /https?:\/\/[^\s<>"']+/g;

export function linkify(text: string): Part[] {
  const parts: Part[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const raw = m[0].replace(/[.,;:!?)\]]+$/, "");
    let u: URL;
    try { u = new URL(raw); } catch { continue; }
    const at = m.index ?? 0;
    if (at > last) parts.push({ text: text.slice(last, at) });
    parts.push({ url: u.href, host: u.hostname.replace(/^www\./, ""), path: u.pathname + u.search });
    last = at + raw.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}
