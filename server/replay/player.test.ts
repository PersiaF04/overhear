import { test } from "node:test";
import assert from "node:assert/strict";
import { addressedTo, isDirective, type AgentStatus, type Note, type Proposal } from "../../src/shared/contract.ts";
import type { NewProposal, RoomOps } from "../ports.ts";
import { DEMO } from "./demo.ts";
import { createReplay, type SetTimer } from "./player.ts";

type Call = { op: string; text?: string; notes?: Note[]; proposal?: NewProposal; agent?: AgentStatus };

function fakeRooms() {
  const calls: Call[] = [];
  const rooms: RoomOps = {
    get: () => undefined,
    addUtterance: (_r, speakerName, text) => {
      calls.push({ op: "utterance", text });
      return { id: "u", speakerId: "replay", speakerName, text, at: 0, directive: isDirective(text), ignored: false };
    },
    addNotes: (_r, notes) => { calls.push({ op: "notes", notes }); },
    addProposal: (_r, proposal) => { calls.push({ op: "proposal", proposal }); return proposal as unknown as Proposal; },
    setAgent: (_r, agent) => { calls.push({ op: "agent", agent }); },
  };
  return { rooms, calls };
}

function fakeTimers() {
  const queue: { fn: () => void; ms: number }[] = [];
  const setTimer: SetTimer = (fn, ms) => { queue.push({ fn, ms }); };
  const runAll = () => {
    const ordered = queue.splice(0).map((t, i) => ({ ...t, i })).sort((a, b) => a.ms - b.ms || a.i - b.i);
    for (const t of ordered) t.fn();
    return ordered;
  };
  return { setTimer, runAll };
}

test("plays the whole demo in order with well-formed outputs", () => {
  const { rooms, calls } = fakeRooms();
  const timers = fakeTimers();
  const replay = createReplay(rooms, { setTimer: timers.setTimer });
  replay("room1", "demo");
  assert.equal(replay.isReplaying("room1"), true);
  assert.equal(replay.isReplaying("other"), false);
  const fired = timers.runAll();
  assert.equal(replay.isReplaying("room1"), false);
  assert.ok(fired.at(-1)!.ms >= 120_000, "about two minutes long");

  const said = calls.filter((c) => c.op === "utterance").map((c) => c.text);
  assert.deepEqual(said, DEMO.lines.map((l) => l.text));
  assert.ok(said.length >= 20 && said.length <= 25);
  assert.equal(calls.filter((c) => c.op === "notes").length, 4); // three Scribe batches plus the disagreement flag
  const proposals = calls.filter((c) => c.op === "proposal").map((c) => c.proposal!);
  assert.deepEqual(proposals.map((p) => [p.agentId, p.kind]), [
    ["sketcher", "mockup"], ["architect", "architecture"], ["sketcher", "mockup"], ["engineer", "build"],
  ]);
  // Each drawing is moved to its own space.
  assert.deepEqual(proposals.filter((p) => p.elements.length).map((p) => Math.min(...p.elements.map((e) => e.x))), [0, 1000, 2000]);
  // Revised mockup comes after the second directive.
  const idx = (pred: (c: Call) => boolean) => calls.findIndex(pred);
  const secondDirective = idx((c) => c.op === "utterance" && c.text!.includes("agents panel on the right"));
  assert.ok(idx((c) => c.proposal?.title === "Editor screen, revised") > secondDirective);
  // Agent statuses go thinking -> drawing -> listening around each proposal.
  const arch = calls.filter((c) => c.agent?.id === "architect").map((c) => c.agent!.state);
  assert.deepEqual(arch, ["listening", "thinking", "drawing", "listening"]);
  const sketch = calls.filter((c) => c.agent?.id === "sketcher").map((c) => c.agent!.state);
  assert.deepEqual(sketch.slice(1, 5), ["interrupted", "thinking", "drawing", "listening"]);
  // Proposals are well-formed: unique ids, arrows bound to existing elements.
  for (const p of proposals) {
    const ids = p.elements.map((e) => e.id);
    assert.equal(new Set(ids).size, ids.length, `${p.title}: ids unique`);
    for (const e of p.elements) {
      if (e.start) assert.ok(ids.includes(e.start.id), `${p.title}: start ${e.start.id}`);
      if (e.end) assert.ok(ids.includes(e.end.id), `${p.title}: end ${e.end.id}`);
    }
    if (p.kind === "mockup") assert.ok(p.elements.length >= 15 && p.elements.length <= 25);
    if (p.kind === "architecture") assert.ok(p.elements.some((e) => e.type === "arrow" && e.start && e.end));
    assert.ok(p.basedOn.length > 0 && p.summary.length > 0);
  }
});

test("exactly the two scripted directives are flagged", () => {
  const directives = DEMO.lines.filter((l) => isDirective(l.text)).map((l) => l.text);
  assert.deepEqual(directives, [
    "Helper, draw the main editor screen.",
    "Helper, put the agents panel on the right and add a timeline along the bottom.",
  ]);
});

test("speed shortens delays, stop cancels, unknown script throws", () => {
  const { rooms, calls } = fakeRooms();
  const timers = fakeTimers();
  const replay = createReplay(rooms, { setTimer: timers.setTimer, speed: 4 });
  assert.throws(() => replay("r", "nope"), /unknown script/);
  replay("r", "demo");
  replay.stop("r");
  const fired = timers.runAll();
  assert.ok(fired.at(-1)!.ms < 40_000);
  assert.equal(calls.length, 0);
  assert.equal(replay.isReplaying("r"), false);
});

test("#215: an Engineer line ends the demo with a build card whose recorded app builds offline", () => {
  const { rooms, calls } = fakeRooms();
  const timers = fakeTimers();
  rooms.addProposal = (_r, proposal) => { calls.push({ op: "proposal", proposal }); return { ...proposal, id: `p${calls.length}` } as unknown as Proposal; };
  const replay = createReplay(rooms, { setTimer: timers.setTimer });
  replay("room1", "demo");
  timers.runAll();
  const line = calls.findIndex((c) => c.op === "utterance" && /^Engineer, build it/.test(c.text!));
  const card = calls.findIndex((c) => c.proposal?.kind === "build");
  assert.ok(line >= 0 && card > line, "the card follows the Engineer line");
  assert.equal(addressedTo(calls[line].text!)?.role, "engineer");
  assert.equal(calls.slice(card).some((c) => c.agent?.id === "engineer" && c.agent.state === "drawing"), false, "a build card is not drawn");
  const page = replay.recordedPage(`p${card + 1}`);
  assert.match(page ?? "", /^<!doctype html>[\s\S]*<\/html>$/);
  assert.equal(replay.recordedPage("nope"), undefined);
});
