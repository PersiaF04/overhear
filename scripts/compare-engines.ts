// Lean vs full on the same conversation (#226, docs/lean-mode.md). Against a running server:
//   node scripts/compare-engines.ts http://localhost:8787 [--source live|replay] [--speed 1] [--out docs/lean-mode-report.md] [--check]
// live (default): a fresh room per mode; the demo's people join and say its lines through POST /utterances on the demo's
// timing, so the live agents run (a real key: OVERHEAR_MODEL=api + ANTHROPIC_API_KEY). Drawing cards are approved as
// they come, the recap is asked for once, then usage.byAgent, notes and drawings are read back.
// replay: the recorded demo (no model calls), to check the script offline. OVERHEAR_CREATE_TOKEN is sent if set.
// --check (CI, #234): exit 1 unless both modes behaved (server/compare/check.ts); meant for a live run on OVERHEAR_MODEL=fake.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import type { EngineMode, Participant, RoomState } from "../src/shared/contract.ts";
import { checkModes } from "../server/compare/check.ts";
import { renderReport, skeletonSvg, type ModeResult } from "../server/compare/report.ts";
import { busy, drawingsOf, replayEndMs, toApprove } from "../server/compare/watch.ts";
import { SCRIPTS } from "../server/replay/demo.ts";

const args = process.argv.slice(2);
const check = args.includes("--check") && !!args.splice(args.indexOf("--check"), 1);
const flag = (name: string, d: string) => { const i = args.indexOf(name); return i < 0 ? d : args.splice(i, 2)[1]; };
const source = flag("--source", "live") as ModeResult["source"], speed = Number(flag("--speed", "1")), out = flag("--out", "docs/lean-mode-report.md");
const server = args[0]?.replace(/\/$/, "");
if (!server || (source !== "live" && source !== "replay") || !(speed > 0)) {
  console.error("usage: compare-engines.ts <server-url> [--source live|replay] [--speed 1] [--out docs/lean-mode-report.md] [--check]");
  process.exit(2);
}
const demo = SCRIPTS.demo;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function api<T>(path: string, body?: object, key?: string): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json", ...(key ? { "x-overhear-key": key } : {}) };
  if (process.env.OVERHEAR_CREATE_TOKEN) headers["x-overhear-create-token"] = process.env.OVERHEAR_CREATE_TOKEN;
  const res = await fetch(server + path, body ? { method: "POST", headers, body: JSON.stringify(body) } : { headers });
  if (!res.ok) throw new Error(`${body ? "POST" : "GET"} ${path}: ${res.status} ${await res.text()}`);
  return (res.status === 204 || res.status === 202 ? undefined : await res.json()) as T;
}

async function runMode(engine: EngineMode): Promise<ModeResult> {
  const { roomId } = await api<{ roomId: string }>("/api/rooms", { title: `Compare ${engine} (${source})` });
  const r = `/api/rooms/${roomId}`;
  const people = new Map<string, Participant & { key: string }>();
  for (const name of [...new Set(demo.lines.map((l) => l.speaker))]) { // the first to join is the host
    const p = await api<Participant & { key: string }>(`${r}/join`, { name }, undefined);
    await api(`${r}/consent`, { participantId: p.id }, p.key);
    people.set(name, p);
  }
  const host = [...people.values()][0];
  const approve = async () => {
    for (const id of toApprove(await api<RoomState>(r))) await api(`${r}/proposals/${id}/vote`, { participantId: host.id, vote: "approve" }, host.key).catch(() => {});
  };
  let ends: number;
  if (source === "replay") {
    await api(`${r}/replay`, { script: "demo", engine, participantId: host.id }, host.key);
    ends = Date.now() + replayEndMs(demo) + 2000;
  } else {
    await api(`${r}/engine`, { participantId: host.id, engine }, host.key);
    const start = Date.now();
    for (const line of demo.lines) {
      for (let wait = start + line.at / speed - Date.now(); wait > 0; wait = start + line.at / speed - Date.now()) { await approve(); await sleep(Math.min(wait, 1000)); }
      const p = people.get(line.speaker)!;
      await api(`${r}/utterances`, { participantId: p.id, text: line.text }, p.key);
    }
    ends = Date.now() + 10_000; // past the coordinator's 8 s quiet batch
  }
  // Done once past the end and no agent has worked for 5 s (at most 3 minutes more).
  for (let calm = 0, stop = ends + 180_000; Date.now() < stop && (Date.now() < ends || calm < 5); await sleep(1000)) {
    await approve();
    calm = busy(await api<RoomState>(r)) ? 0 : calm + 1;
  }
  await approve();
  // The recap: a model call in ai mode, a template in lean. Not for the replay, so it makes no model call at all.
  if (source === "live") await api(`${r}/recap?participantId=${host.id}&format=json`, undefined, host.key);
  const room = await api<RoomState>(r);
  const dir = join(dirname(out), "lean-mode-report");
  mkdirSync(dir, { recursive: true });
  const drawings = drawingsOf(room).map((d, i) => {
    const file = join(dir, `${engine}-${i + 1}.svg`);
    writeFileSync(file, skeletonSvg(d.elements));
    return { title: d.title, agentId: d.agentId, svg: relative(dirname(out), file).replace(/\\/g, "/") };
  });
  console.log(`${engine}: room ${roomId}, ${room.usage?.runs ?? 0} runs, ${room.notes.length} notes, ${drawings.length} drawings`);
  return { engine, source, lines: room.usage?.byAgent ?? [], notes: room.notes.map((n) => ({ kind: n.kind, text: n.text })), drawings };
}

const results = [await runMode("ai"), await runMode("lean")];
writeFileSync(out, renderReport(results, { date: new Date().toISOString().slice(0, 10), server, speed: source === "replay" ? 1 : speed }));
console.log(`wrote ${out}`);
if (check) {
  const problems = checkModes(results);
  for (const p of problems) console.error(`check failed: ${p}`);
  if (problems.length) process.exit(1);
  console.log("check passed: both modes ran the demo");
}
