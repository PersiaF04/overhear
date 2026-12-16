// The lean/full comparison (#226, docs/lean-mode.md): prices, cost per usage line, a plain SVG of a drawing and the
// Markdown report. Pure, so scripts/compare-engines.ts only does the HTTP and the files.
import type { EngineMode, Note, SkeletonElement, UsageLine } from "../../src/shared/contract.ts";

export interface Price { input: number; output: number; cacheWrite: number; cacheRead: number }
/** $ per million tokens: the one price table. Cache writes are the 5-minute TTL (1.25x input), which is what lean
 * agent calls use; Haiku 5.5 is the rate for prompts up to 100K tokens. */
export const PRICES: Record<string, Price> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
};
export const PRICES_SOURCE = "Anthropic's first-party API prices from the claude-api skill's model table (cached 2026-11-03), " +
  "read 2026-12-16: input and output per model; cache reads at 0.05x input on Opus 5.5 and Sonnet 5.5 and 0.1x elsewhere; " +
  "5-minute cache writes at 1.25x input. Check https://platform.claude.com/docs/en/about-claude/pricing before quoting a figure.";

/** Estimated $ for one line. 0 for a line with no calls (gate skips only); undefined when the tokens or the model's
 * price aren't known (the claude CLI reports no tokens). */
export function cost(l: UsageLine, prices = PRICES): number | undefined {
  if (!l.runs) return 0;
  const p = l.model ? prices[l.model] : undefined;
  if (!p) return undefined;
  return (l.inputTokens * p.input + l.outputTokens * p.output + l.cacheWriteTokens * p.cacheWrite + l.cacheReadTokens * p.cacheRead) / 1e6;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
type Pt = [number, number];

/** A drawing's skeleton elements as a plain SVG (boxes, ellipses, diamonds, text, arrows): enough to compare two
 * drawings side by side, with no browser. For Excalidraw's own look, run docs/architecture/render.mjs on the scene. */
export function skeletonSvg(elements: SkeletonElement[]): string {
  const box = (e: SkeletonElement) => ({ x: num(e.x), y: num(e.y), w: num(e.width), h: num(e.height) });
  const byId = new Map(elements.filter((e) => e.id).map((e) => [e.id!, e]));
  const center = (id?: string): Pt | undefined => { const e = id ? byId.get(id) : undefined; if (!e) return undefined; const b = box(e); return [b.x + b.w / 2, b.y + b.h / 2]; };
  const path = (e: SkeletonElement): Pt[] => {
    const b = box(e);
    if (Array.isArray(e.points) && e.points.length > 1) return (e.points as Pt[]).map(([px, py]) => [b.x + num(px), b.y + num(py)]);
    const a = center(e.start?.id), z = center(e.end?.id);
    return a && z ? [a, z] : [[b.x, b.y], [b.x + b.w, b.y + b.h]];
  };
  const text = (x: number, y: number, s: string, size = 16, anchor = "middle") =>
    `<text x="${x}" y="${y}" font-size="${size}" text-anchor="${anchor}" dominant-baseline="middle">${esc(s)}</text>`;
  const lines: string[] = [], shapes: string[] = [];
  const all: Pt[] = [];
  for (const e of elements) {
    const b = box(e), stroke = esc(e.strokeColor ?? "#1e1e1e"), fill = esc(e.backgroundColor && e.backgroundColor !== "transparent" ? e.backgroundColor : "#ffffff");
    const style = `stroke="${stroke}" stroke-width="2" fill="${fill}"`;
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    if (e.type === "arrow" || e.type === "line") {
      const pts = path(e); all.push(...pts);
      lines.push(`<polyline points="${pts.map((p) => p.join(",")).join(" ")}" stroke="${stroke}" stroke-width="2" fill="none"${e.type === "arrow" ? ' marker-end="url(#a)"' : ""}/>`);
      const mid = pts[Math.floor((pts.length - 1) / 2)], end = pts[Math.floor((pts.length - 1) / 2) + 1] ?? mid;
      if (e.label?.text) lines.push(text((mid[0] + end[0]) / 2, (mid[1] + end[1]) / 2 - 10, e.label.text, 12));
      continue;
    }
    all.push([b.x, b.y], [b.x + b.w, b.y + b.h]);
    if (e.type === "rectangle") shapes.push(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="6" ${style}/>`);
    else if (e.type === "ellipse") shapes.push(`<ellipse cx="${cx}" cy="${cy}" rx="${b.w / 2}" ry="${b.h / 2}" ${style}/>`);
    else if (e.type === "diamond") shapes.push(`<polygon points="${cx},${b.y} ${b.x + b.w},${cy} ${cx},${b.y + b.h} ${b.x},${cy}" ${style}/>`);
    else if (e.type === "text") { shapes.push(text(b.x, b.y + num(e.fontSize, 16) / 2, e.text ?? "", num(e.fontSize, 16), "start")); all.push([b.x + (e.text ?? "").length * 8, b.y + 20]); }
    if (e.type !== "text" && e.label?.text) shapes.push(text(cx, cy, e.label.text, Math.min(16, num(e.fontSize, 16))));
  }
  const pad = 20, xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  const x = xs.length ? Math.min(...xs) - pad : 0, y = ys.length ? Math.min(...ys) - pad : 0;
  const w = xs.length ? Math.max(...xs) + pad - x : 100, h = ys.length ? Math.max(...ys) + pad - y : 100;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}" font-family="sans-serif">` +
    '<defs><marker id="a" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M0,0 L10,5 L0,10 z"/></marker></defs>' +
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#ffffff"/>${lines.join("")}${shapes.join("")}</svg>\n`;
}

/** One mode's run of the demo, as the script read it back from the room. */
export interface ModeResult {
  engine: EngineMode;
  /** live: the demo's lines went through POST /utterances, so the agents made real calls. replay: recorded outputs, no calls. */
  source: "live" | "replay";
  lines: UsageLine[];
  notes: Pick<Note, "kind" | "text">[];
  /** Final drawings: title, agent and the SVG's path relative to the report. */
  drawings: { title: string; agentId: string; svg: string }[];
}

const SOURCE = {
  live: "**Real:** the demo's lines were said into a fresh room through `POST /utterances`, so every run is a model call the agents made. " +
    "Tokens and models come from the Anthropic API; a line with no model ran on the claude CLI (or the test-only fake model), which reports none, so it has characters and no $.",
  replay: "**Recorded:** the replay plays the agents' recorded outputs and pauses the live agents, so no model ran. " +
    "Its runs and $ are 0 by design and say nothing about cost; only the outputs can be compared.",
};
type Count = "runs" | "skipped" | "inputTokens" | "outputTokens" | "cacheReadTokens" | "cacheWriteTokens";
const COUNTS: Count[] = ["runs", "skipped", "inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens"];
const usd = (v: number | undefined) => (v === undefined ? "n/a" : `$${v.toFixed(4)}`);
/** The whole mode's $, or undefined if any line can't be priced. */
export const totalCost = (ls: UsageLine[]) => ls.reduce<number | undefined>((n, l) => { const c = cost(l); return n === undefined || c === undefined ? undefined : n + c; }, 0);
const side = (rs: ModeResult[], cell: (r: ModeResult) => string) =>
  `<table><tr>${rs.map((r) => `<th>${r.engine}</th>`).join("")}</tr><tr>${rs.map((r) => `<td valign="top">${cell(r)}</td>`).join("")}</tr></table>`;
const row = (cells: (string | number)[]) => `| ${cells.join(" | ")} |`;

/** The report for docs/: what is real, totals and $ per mode, per agent, then each mode's notes and drawings side by side. */
export function renderReport(results: ModeResult[], meta: { date: string; server: string; speed: number }): string {
  return [`# Lean mode report (#226)`, "",
    `${meta.date}, server ${meta.server}, the demo conversation at ${meta.speed}x speed. Made by \`scripts/compare-engines.ts\` (docs/lean-mode.md).`, "",
    ...results.map((r) => `- \`${r.engine}\` (${r.source}): ${SOURCE[r.source]}`), "",
    "## Totals", "", row(["Mode", "Source", "Runs", "Skipped", "Input tok", "Output tok", "Cache read", "Cache write", "Est. $"]), "|---|---|--:|--:|--:|--:|--:|--:|--:|",
    ...results.map((r) => row([r.engine, r.source, ...COUNTS.map((k) => r.lines.reduce((n, l) => n + l[k], 0)), usd(totalCost(r.lines))])),
    "", "## Per agent", "", row(["Mode", "Agent", "Model", "Runs", "Skipped", "Input tok", "Output tok", "Cache read", "Cache write", "Chars in / out", "Est. $"]),
    "|---|---|---|--:|--:|--:|--:|--:|--:|--:|--:|",
    ...results.flatMap((r) => r.lines.map((l) => row([r.engine, l.agent, l.model ?? "-", ...COUNTS.map((k) => l[k]), `${l.inputChars} / ${l.outputChars}`, usd(cost(l))]))),
    "", "## Notes", "", side(results, (r) => r.notes.length ? `<ul>${r.notes.map((n) => `<li><b>${n.kind}</b>: ${esc(n.text)}</li>`).join("")}</ul>` : "<i>none</i>"),
    "", "## Drawings", "", side(results, (r) => r.drawings.map((d) => `<p><b>${esc(d.title)}</b> (${d.agentId})<br><img src="${esc(d.svg)}" width="420"></p>`).join("") || "<i>none</i>"),
    "", "## Prices ($ per million tokens)", "", row(["Model", "Input", "Output", "Cache write (5 min)", "Cache read"]), "|---|--:|--:|--:|--:|",
    ...Object.entries(PRICES).map(([m, p]) => row([m, p.input, p.output, p.cacheWrite, p.cacheRead])), "", PRICES_SOURCE, ""].join("\n");
}
