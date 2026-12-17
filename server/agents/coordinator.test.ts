import { test, mock } from "node:test";
import assert from "node:assert/strict";
import type { AgentStatus, Note, Proposal, RoomState, Utterance } from "../../src/shared/contract.ts";
import type { NewProposal, RoomOps } from "../ports.ts";
import { createCoordinator } from "./coordinator.ts";

const flush = () => new Promise((r) => setImmediate(r));
const DRAW = JSON.stringify({ title: "Login", summary: "S", basedOn: ["u1"], elements: [1, 2, 3].map((i) => ({ type: "rectangle", x: i * 10, y: 0, width: 5, height: 5 })) });

// Full mode ("ai") unless a test picks lean: a room with no engine would follow OVERHEAR_ENGINE in the shell.
function fakeRooms() {
  const room: RoomState = { id: "r", title: "", hostId: null, approvalMode: "host", participants: [], transcript: [], notes: [], canvas: [], proposals: [], agents: [], version: 0, build: { status: "idle" }, engine: "ai" };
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

function setup(engine?: "ai" | "lean") {
  mock.timers.enable({ apis: ["setTimeout"] });
  const f = fakeRooms(); const m = fakeRun(); const skips: string[] = [];
  if (engine) f.room.engine = engine;
  const c = createCoordinator(f.ops, m.run, { onSkip: (_r, id) => skips.push(id) });
  const say = (text: string) => c.onUtterance("r", f.ops.addUtterance("r", "Ana", text));
  return { ...f, ...m, c, say, skips };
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

test("#227 lean: small talk starts no drawing run and the chips stay listening; Scribe always runs", async () => {
  const t = setup("lean");
  t.say("lunch?"); t.say("the cafe again"); t.say("sure");
  assert.deepEqual([t.of("Scribe").length, t.of("Sketcher").length, t.of("Architect").length], [1, 0, 0]);
  assert.deepEqual(t.skips, ["sketcher", "architect"]);
  const drawers = t.statuses.filter((s) => s.id !== "scribe");
  assert.ok(drawers.every((s) => s.state === "listening"), "never thinking");
  t.of("Scribe")[0].resolve('{"notes":[]}'); await flush();
  t.say("the login screen has two buttons"); t.say("ok"); t.say("yes");
  assert.deepEqual([t.of("Scribe").length, t.of("Sketcher").length, t.of("Architect").length], [2, 1, 0], "only new lines count");
  t.say("the API then writes to a queue"); t.say("mm"); t.say("right");
  assert.equal(t.of("Architect").length, 1);
  t.of("Architect")[0].resolve('{"none":true}'); await flush();
  t.room.transcript.splice(0); // trimmed or cleared: the lane's last line is gone, so all that's there is new
  t.say("then we retry"); t.say("ok"); t.say("fine");
  assert.equal(t.of("Architect").length, 2);
  mock.timers.reset();
});

test("#227 lean: a directive or a nudge runs past the gate", () => {
  const t = setup("lean");
  t.say("helper, draw it");
  mock.timers.tick(1000);
  assert.equal(t.of("Sketcher").length, 1);
  t.c.nudge("r");
  assert.deepEqual([t.of("Scribe").length, t.of("Architect").length], [1, 1]);
  assert.deepEqual(t.skips, []);
  mock.timers.reset();
});

test("#227 full mode: small talk still runs every agent", () => {
  const t = setup("ai");
  t.say("lunch?"); t.say("the cafe again"); t.say("sure");
  assert.equal(t.calls.length, 3);
  assert.deepEqual(t.skips, []);
  mock.timers.reset();
});

test("#228 lean: the Architect is asked for a graph and its reply is laid out; full mode keeps the element prompt", async () => {
  const t = setup("lean");
  t.c.nudge("r");
  const ask = t.of("Architect")[0];
  assert.match(ask.system, /"nodes":/);
  ask.resolve("no graph"); await flush();
  assert.match(t.of("Architect")[1].prompt, /not valid JSON/, "an unusable graph is retried like any reply");
  t.of("Architect")[1].resolve(JSON.stringify({ title: "API", nodes: [{ id: "a", label: "Web" }, { id: "b", label: "API" }], edges: [{ from: "a", to: "b" }] })); await flush();
  mock.timers.tick(1000); await flush();
  const els = t.room.proposals[0].elements;
  const arrow = els.find((e) => e.type === "arrow")!;
  assert.deepEqual([arrow.start?.id, arrow.end?.id], [els[0].id, els[1].id], "bound to the placed boxes");
  assert.doesNotMatch(t.of("Sketcher")[0].system, /"nodes":/, "the Sketcher has its own lean variant, not the graph one");
  mock.timers.reset();
  const full = setup("ai");
  full.c.nudge("r");
  assert.match(full.of("Architect")[0].system, /"elements":/);
  mock.timers.reset();
});

test("#229 lean: the Sketcher is asked for components and its wireframe is placed; full mode keeps the element prompt", async () => {
  const t = setup("lean");
  t.c.nudge("r");
  const ask = t.of("Sketcher")[0];
  assert.match(ask.system, /"components":/);
  ask.resolve(JSON.stringify({ title: "Login", device: "mobile", components: [{ type: "input", label: "Email" }, { type: "button", label: "Sign in" }] })); await flush();
  mock.timers.tick(1000); await flush();
  assert.deepEqual(t.room.proposals[0].elements.map((e) => e.label?.text), [undefined, "Email", "Sign in"], "the frame, then the components");
  mock.timers.reset();
  const full = setup("ai");
  full.c.nudge("r");
  assert.match(full.of("Sketcher")[0].system, /"elements":/);
  mock.timers.reset();
});

test("#230 lean: a clear ask for a common screen is drawn from a template with no model call", async () => {
  const t = setup("lean");
  t.say("We need a login screen with email and Google"); t.say("ok"); t.say("yes");
  assert.equal(t.of("Sketcher").length, 0, "no model call");
  mock.timers.tick(1000); await flush();
  const p = t.room.proposals[0];
  assert.deepEqual([p.agentId, p.title, p.summary, p.basedOn], ["sketcher", "Sign in", "From template: a standard sign-in screen.", ["u1"]]);
  assert.ok(p.elements.some((e) => e.label?.text === "Continue with Google"));
  assert.ok(p.elements.every((e) => e.id?.startsWith("sketcher-")), "placed like a model drawing");
  t.say("and a settings page"); t.say("ok"); t.say("fine");
  assert.equal(t.of("Sketcher").length, 0, "another clear screen: another template");
  mock.timers.reset();
});

test("#230 unclear talk, a directive, a revision and full mode still ask the model", () => {
  const ask = (engine: "ai" | "lean", ...says: string[]) => { const t = setup(engine); for (const s of says) t.say(s); mock.timers.tick(1000); mock.timers.reset(); return t; };
  assert.equal(ask("lean", "a login screen and a settings page", "ok", "yes").of("Sketcher").length, 1, "two screens");
  assert.equal(ask("lean", "the screen needs a map", "ok", "yes").of("Sketcher").length, 1, "no template");
  assert.match(ask("lean", "helper, draw the login screen").of("Sketcher")[0].prompt, /^Instruction from Ana/, "a directive");
  assert.equal(ask("ai", "We need a login screen with email and Google", "ok", "yes").of("Sketcher").length, 1, "full mode");
  const t = setup("lean");
  t.room.drawings = [{ id: "d1", title: "Login", kind: "mockup", agentId: "sketcher", elementIds: [], version: 1, proposalId: "p", updatedAt: 0 }];
  t.say("the login screen needs Apple too"); t.say("ok"); t.say("yes");
  assert.equal(t.of("Sketcher").length, 1, "a revision");
  mock.timers.reset();
});
