import { test } from "node:test";
import assert from "node:assert/strict";
import type { RoomState, Utterance } from "../../src/shared/contract.ts";
import { agentById, buildPrompt, extractJson, parseOutput, routeDirective } from "./agents.ts";

const u = (id: string, text: string, directive = false): Utterance =>
  ({ id, speakerId: "p1", speakerName: "Ana", text, at: 0, directive, ignored: false });

const room = (): RoomState => ({
  id: "r", title: "t", hostId: null, approvalMode: "host", participants: [], notes: [], canvas: [], agents: [], version: 0, build: { status: "idle" },
  transcript: [u("u1", "We need a login screen"), u("u2", "helper, draw it", true)],
  proposals: [{ id: "x", agentId: "sketcher", kind: "mockup", title: "Login v1", summary: "", elements: [], notes: [], basedOn: [], status: "pending", votes: {}, createdAt: 0 }],
});

test("directive routing", () => {
  assert.equal(routeDirective("helper, draw the signup page"), "sketcher");
  assert.equal(routeDirective("hey helper show the backend"), "architect");
  assert.equal(routeDirective("helper remember that we use Postgres"), "scribe");
  assert.equal(routeDirective("helper do something"), "sketcher");
});

test("prompt puts directives first and lists pending proposal", () => {
  const p = buildPrompt(agentById("sketcher"), room(), [u("u2", "helper, draw it", true)], { x: 1000, y: 0 });
  assert.match(p, /^Instruction from Ana: helper, draw it/);
  assert.match(p, /\[u1\] Ana: We need a login screen/);
  assert.doesNotMatch(p, /\[u2\]/);
  assert.match(p, /Your pending proposal: Login v1/);
  assert.match(p, /Origin: x=1000/);
});

test("extractJson strips fences and prose", () => {
  assert.deepEqual(extractJson('Sure!\n```json\n{"a":{"b":1}}\n```'), { a: { b: 1 } });
  assert.equal(extractJson("no json here"), undefined);
});

test("parseOutput validates shapes", () => {
  const notes = parseOutput(agentById("scribe"), '{"notes":[{"kind":"idea","text":"x","by":"Ana"},{"kind":"bad","text":"y"}]}');
  assert.deepEqual(notes, { type: "notes", notes: [{ kind: "idea", text: "x", by: "Ana" }] });
  assert.equal(parseOutput(agentById("scribe"), '{"foo":1}'), null);
  const el = { type: "rectangle", x: 0, y: 0, width: 10, height: 10 };
  const d = parseOutput(agentById("architect"), JSON.stringify({ kind: "flow", title: "T", summary: "S", basedOn: ["u1"], elements: [el, el, el] }));
  assert.equal(d?.type === "drawing" && d.drawing.kind, "flow");
  assert.equal(parseOutput(agentById("sketcher"), '{"title":"T","elements":[]}'), null);
  assert.deepEqual(parseOutput(agentById("sketcher"), '{"none":true}'), { type: "none" });
  const bad = { type: "arrow", x: 0, y: 0, points: [null, [1, 1]] };
  assert.equal(parseOutput(agentById("architect"), JSON.stringify({ title: "T", elements: [el, el, bad] })), null);
});

test("#93: drawing agents see their approved drawings in full and may revise one", () => {
  const r = room();
  r.canvas = [
    { type: "rectangle", id: "s-0", x: 1000, y: 0, width: 300, height: 600, label: { text: "Home" } },
    { type: "text", id: "s-1", x: 1010, y: 10, text: "Welcome" },
    { type: "arrow", id: "a-0", x: 0, y: 0, start: { id: "b1" }, end: { id: "b2" } },
  ];
  r.drawings = [
    { id: "d1", title: "Home screen", kind: "mockup", agentId: "sketcher", elementIds: ["s-0", "s-1"], version: 2, proposalId: "p", updatedAt: 0 },
    { id: "d2", title: "Backend", kind: "architecture", agentId: "architect", elementIds: ["a-0"], version: 1, proposalId: "q", updatedAt: 0 },
  ];
  const p = buildPrompt(agentById("sketcher"), r, []);
  assert.match(p, /Drawing d1 "Home screen" v2:\n {2}s-0 rectangle "Home" @1000,0 300x600\n {2}s-1 text "Welcome" @1010,10/);
  assert.doesNotMatch(p, /d2/, "only its own drawings");
  assert.match(buildPrompt(agentById("architect"), r, []), /a-0 arrow @0,0 b1->b2/);
  assert.doesNotMatch(buildPrompt(agentById("scribe"), r, []), /Drawing d/);
  const el = { type: "rectangle", x: 0, y: 0 };
  const out = parseOutput(agentById("sketcher"), JSON.stringify({ revises: "d1", title: "Home v3", elements: [el, el, el] }));
  assert.equal(out?.type === "drawing" && out.drawing.revises, "d1");
  const fresh = parseOutput(agentById("sketcher"), JSON.stringify({ title: "New", elements: [el, el, el] }));
  assert.equal(fresh?.type === "drawing" && "revises" in fresh.drawing, false);
});
