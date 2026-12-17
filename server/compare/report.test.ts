import { test } from "node:test";
import assert from "node:assert/strict";
import type { UsageLine } from "../../src/shared/contract.ts";
import { cost, PRICES, renderReport, skeletonSvg, totalCost } from "./report.ts";

const line = (o: Partial<UsageLine>): UsageLine => ({ agent: "scribe", engine: "ai", runs: 1, skipped: 0, inputChars: 0, outputChars: 0,
  inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, ...o });

test("report: cost prices each token kind at its model's rate", () => {
  // Haiku: 1M input $0.10 + 2M output $1.00 + 10M cache reads $0.10 + 1M cache writes $0.125
  const haiku = line({ model: "claude-haiku-5-5", inputTokens: 1e6, outputTokens: 2e6, cacheReadTokens: 1e7, cacheWriteTokens: 1e6 });
  assert.equal(cost(haiku)!.toFixed(4), "1.3250");
  assert.equal(cost(line({ model: "claude-opus-5-5", inputTokens: 1000, outputTokens: 1000 })), 0.024); // the same tokens on Opus
  assert.equal(cost(line({ model: "claude-sonnet-5-5", cacheReadTokens: 1e6 })), 0.1);
  assert.equal(cost(line({ runs: 0, skipped: 4 })), 0); // gate skips cost nothing
  assert.equal(cost(line({ inputChars: 900 })), undefined); // the CLI reports no tokens: no price, not $0
  assert.equal(cost(line({ model: "claude-unknown" })), undefined);
  for (const p of Object.values(PRICES)) assert.equal(p.cacheWrite, p.input * 1.25);
});

test("report: a mode's total is unknown if any line is", () => {
  const priced = line({ model: "claude-haiku-5-5", outputTokens: 2e6 });
  assert.equal(totalCost([priced, line({ runs: 0, skipped: 2 })]), 1);
  assert.equal(totalCost([priced, line({})]), undefined);
  assert.equal(totalCost([]), 0);
});

test("report: skeletonSvg draws shapes with labels and bound arrows between their centres, escaped", () => {
  const svg = skeletonSvg([
    { type: "arrow", id: "e", x: 0, y: 0, start: { id: "a" }, end: { id: "b" }, label: { text: "calls" } },
    { type: "rectangle", id: "a", x: 0, y: 0, width: 100, height: 50, label: { text: "UI <web>" } },
    { type: "ellipse", id: "b", x: 200, y: 0, width: 100, height: 50 },
    { type: "diamond", x: 0, y: 100, width: 40, height: 40 },
    { type: "text", x: 0, y: 200, text: "a & b" },
    { type: "line", x: 10, y: 300, points: [[0, 0], [50, 0]] },
  ]);
  assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="-20 -20 /);
  assert.match(svg, /<polyline points="50,25 250,25"[^>]*marker-end/); // centre to centre
  assert.match(svg, /<polyline points="10,300 60,300"[^>]*fill="none"\/>/); // a line has no arrowhead
  assert.match(svg, /<rect x="0" y="0" width="100" height="50"/);
  assert.match(svg, /<ellipse cx="250" cy="25"/);
  assert.match(svg, /<polygon points="20,100 40,120 20,140 0,120"/);
  for (const t of ["UI &lt;web&gt;", "a &amp; b", ">calls<"]) assert.ok(svg.includes(t), t);
  assert.ok(svg.indexOf("<polyline") < svg.indexOf("<rect x=\"0\"")); // arrows under the shapes
  assert.match(skeletonSvg([]), /viewBox="0 0 100 100"/);
});

test("report: says which numbers are real, prices each line and puts the modes side by side", () => {
  const md = renderReport([
    { engine: "ai", source: "live", lines: [line({ model: "claude-sonnet-5-5", inputTokens: 1e6 }), line({ agent: "recap" })],
      notes: [{ kind: "decision", text: "Use <Postgres>" }], drawings: [{ title: "Login", agentId: "sketcher", svg: "lean-mode-report/ai-1.svg" }] },
    { engine: "lean", source: "replay", lines: [], notes: [], drawings: [] },
  ], { date: "2026-12-16", server: "http://localhost:8787", speed: 2 });
  assert.match(md, /^# Lean mode report \(#226\)/);
  assert.match(md, /`ai` \(live\): \*\*Real:\*\*/);
  assert.match(md, /`lean` \(replay\): \*\*Recorded:\*\*/);
  assert.match(md, /\| ai \| live \| 2 \| 0 \| 1000000 \| 0 \| 0 \| 0 \| n\/a \|/); // the CLI-run recap leaves the total unpriced
  assert.match(md, /\| ai \| scribe \| claude-sonnet-5-5 \| 1 \| 0 \| 1000000 \|.*\| \$2\.0000 \|/);
  assert.match(md, /\| lean \| replay \| 0 \| 0 \| 0 \| 0 \| 0 \| 0 \| \$0\.0000 \|/);
  assert.ok(md.includes("<li><b>decision</b>: Use &lt;Postgres&gt;</li>"));
  assert.ok(md.includes('<img src="lean-mode-report/ai-1.svg" width="420">'));
  assert.match(md, /<th>ai<\/th><th>lean<\/th>/);
  assert.match(md, /\| claude-haiku-5-5 \| 0\.1 \| 0\.5 \| 0\.125 \| 0\.01 \|/);
});
