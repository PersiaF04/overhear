import { test, mock } from "node:test";
import assert from "node:assert/strict";
import type { AgentStatus, Note, Proposal, RoomState, Utterance } from "../../src/shared/contract.ts";
import type { NewProposal, RoomOps } from "../ports.ts";
import { createCoordinator } from "./coordinator.ts";

const flush = () => new Promise((r) => setImmediate(r));
const DRAW = JSON.stringify({ title: "Login", summary: "S", basedOn: ["u1"], elements: [1, 2, 3].map((i) => ({ type: "rectangle", x: i * 10, y: 0, width: 5, height: 5 })) });

function fakeRooms() {
  const room: RoomState = { id: "r", title: "", hostId: null, approvalMode: "host", participants: [], transcript: [], notes: [], canvas: [], proposals: [], agents: [], version: 0, build: { status: "idle" } };
  const statuses: AgentStatus[] = [];
  const ops: RoomOps = {
    get: () => room,
    addUtterance: (_r, speakerName, text) => {
      const u: Utterance = { id: `u${room.transcript.length + 1}`, speakerId: "p", speakerName, text, at: 0, directive: /^(helper|engineer)/i.test(text), ignored: false };
      room.transcript.push(u); return u;
    },
    addNotes: (_r, notes: Note[]) => { room.notes.push(...notes); },
    addProposal: (_r, p: NewProposal) => { const full: Proposal = { ...p, id: `p${room.proposals.length}`, status: "pending", votes: {}, createdAt: 0 }; room.proposals.push(full); return full; },
    setAgent: (_r, s) => { statuses.push(s); },
  };
  return { room, ops, statuses };
}

type Call = { system: string; prompt: string; resolve: (s: string) => void };
function fakeRun() {
  const calls: Call[] = [];
  const run = ({ system, prompt }: { system: string; prompt: string }) => new Promise<string>((resolve) => { calls.push({ system, prompt, resolve }); });
  return { calls, run, of: (name: string) => calls.filter((c) => c.system.startsWith(`You are ${name}`)) };
}

function setup() {
  mock.timers.enable({ apis: ["setTimeout"] });
  const f = fakeRooms(); const m = fakeRun();
  const c = createCoordinator(f.ops, m.run);
  const say = (text: string) => c.onUtterance("r", f.ops.addUtterance("r", "Ana", text));
  return { ...f, ...m, c, say };
}

test("runs all agents after 3 new lines, or after 8 s of quiet", () => {
  const t = setup();
  t.say("one"); t.say("two");
  assert.equal(t.calls.length, 0);
  t.say("three");
  assert.equal(t.calls.length, 3);
  t.say("four");
  mock.timers.tick(7999); assert.equal(t.calls.length, 3);
  mock.timers.tick(1); assert.equal(t.calls.length, 3, "in flight: queued as rerun, not a second call");
  mock.timers.reset();
});

test("a directive interrupts the right agent and discards its stale output", async () => {
  const t = setup();
  t.c.nudge("r");
  const stale = t.of("Sketcher")[0];
  t.say("helper, draw the signup page");
  assert.deepEqual(t.statuses.at(-1), { ...t.statuses.at(-1)!, id: "sketcher", state: "interrupted", task: "Instruction from Ana" });
  mock.timers.tick(1000);
  const fresh = t.of("Sketcher")[1];
  assert.match(fresh.prompt, /^Instruction from Ana: helper, draw the signup page/);
  stale.resolve(DRAW); await flush();
  mock.timers.tick(1000); await flush();
  assert.equal(t.room.proposals.length, 0, "stale result dropped");
  t.say("a"); t.say("b"); t.say("c"); // queues a rerun while the directed drawing is in flight
  fresh.resolve(DRAW); await flush();
  mock.timers.tick(1000); await flush();
  assert.equal(t.room.proposals.length, 1, "directed drawing survives the queued rerun");
  const rerun = t.of("Sketcher")[2];
  assert.doesNotMatch(rerun.prompt, /^Instruction/, "directive consumed after publishing");
  mock.timers.reset();
});

test("#212: an Engineer directive never interrupts or starts a drawing agent", () => {
  const t = setup();
  const before = t.statuses.length;
  t.say("Engineer, make it dark");
  mock.timers.tick(10_000);
  assert.equal(t.statuses.slice(before).some((s) => s.state === "interrupted" || s.state === "thinking"), false);
  assert.equal(t.of("Sketcher").length + t.of("Architect").length, 0);
  mock.timers.reset();
});

test("invalid JSON is retried once, then dropped; notes are deduped", async () => {
  const t = setup();
  t.room.notes.push({ id: "n", kind: "idea", text: "Use maps", at: 0 });
  t.c.nudge("r");
  t.of("Scribe")[0].resolve("not json"); await flush();
  const retry = t.of("Scribe")[1];
  assert.match(retry.prompt, /not valid JSON/);
  retry.resolve('{"notes":[{"kind":"idea","text":"use MAPS"},{"kind":"todo","text":"Ship it"}]}'); await flush();
  assert.deepEqual(t.room.notes.map((n) => n.text), ["Use maps", "Ship it"]);
  t.of("Sketcher")[0].resolve("nope"); await flush();
  t.of("Sketcher")[1].resolve("still nope"); await flush();
  assert.equal(t.of("Sketcher").length, 2);
  assert.equal(t.statuses.filter((s) => s.id === "sketcher").at(-1)!.state, "idle");
  mock.timers.reset();
});

test("model failure leaves the agent waiting, never throws", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  const f = fakeRooms();
  const c = createCoordinator(f.ops, () => Promise.reject(new Error("timeout")));
  c.nudge("r"); await flush();
  assert.ok(f.statuses.slice(-3).every((s) => s.state === "waiting" && s.task === "Model unavailable"));
  mock.timers.reset();
});

test("#93: a revision is laid out where the drawing is, with revises and before", async () => {
  const t = setup();
  t.room.canvas = [{ type: "rectangle", id: "old-0", x: 2000, y: 50, width: 100, height: 100 }, { type: "rectangle", id: "other", x: 0, y: 0, width: 10, height: 10 }];
  t.room.drawings = [{ id: "d1", title: "Login", kind: "mockup", agentId: "sketcher", elementIds: ["old-0"], version: 1, proposalId: "p", updatedAt: 0 }];
  t.c.nudge("r");
  t.of("Sketcher")[0].resolve(JSON.stringify({ ...JSON.parse(DRAW), revises: "d1" })); await flush();
  mock.timers.tick(1000); await flush();
  const p = t.room.proposals[0];
  assert.equal(p.revises, "d1");
  assert.deepEqual(p.before!.map((e) => e.id), ["old-0"]);
  assert.deepEqual([p.elements[0].x, p.elements[0].y], [2000, 50]);
  t.of("Architect")[0].resolve(JSON.stringify({ ...JSON.parse(DRAW), revises: "d1" })); await flush();
  mock.timers.tick(1000); await flush();
  assert.equal(t.room.proposals[1].revises, undefined, "another agent's drawing id: drawn as a new one");
  mock.timers.reset();
});
