import { test } from "node:test";
import assert from "node:assert/strict";
import type { RoomState } from "../../src/shared/contract.ts";
import { agentById, buildPrompt } from "./agents.ts";
import { layoutGraph } from "./graphLayout.ts";
import { LEAN } from "./lean.ts";
import { placeElements } from "./layout.ts";
import { screenFromElements } from "./wireframe.ts";

const lean = LEAN.architect;
const GRAPH = { kind: "flow", title: "Checkout", summary: "S", basedOn: ["u1"], nodes: [{ id: "web", label: "Web", shape: "actor" }, { id: "api", label: "API" }, { id: "api", label: "Dup" }, { id: "db", label: "Orders", shape: "cloud" }],
  edges: [{ from: "web", to: "api", label: "HTTPS" }, { from: "api", to: "db" }, { from: "api" }] };

test("#228 a graph reply becomes laid-out elements; an unusable one is null so it is retried", () => {
  const out = lean.parse("```json\n" + JSON.stringify({ ...GRAPH, revises: "d1" }) + "\n```");
  assert.ok(out?.type === "drawing");
  assert.deepEqual({ ...out.drawing, elements: [] }, { revises: "d1", kind: "flow", title: "Checkout", summary: "S", basedOn: ["u1"], elements: [] });
  assert.deepEqual(out.drawing.elements.map((e) => [e.type, e.label?.text]), [["ellipse", "Web"], ["rectangle", "API"], ["rectangle", "Orders"], ["arrow", "HTTPS"], ["arrow", undefined]],
    "duplicate ids, unknown shapes and edges without an end are dropped");
  assert.equal(lean.parse("not json"), null);
  assert.equal(lean.parse(JSON.stringify({ title: "T", nodes: [{ id: "a", label: "A" }], edges: [] })), null, "fewer than 2 nodes");
  assert.equal(lean.parse(JSON.stringify({ ...GRAPH, title: "" })), null);
  assert.deepEqual(lean.parse('{"none":true}'), { type: "none" });
});

test("#228 lean prompts give the Architect its drawings as graphs, without coordinates or an origin", () => {
  const els = layoutGraph({ nodes: [{ id: "a", label: "Web" }, { id: "b", label: "API", shape: "db" }], edges: [{ from: "a", to: "b", label: "calls" }] });
  const room = { transcript: [], notes: [], proposals: [], canvas: els, drawings: [{ id: "d1", title: "Backend", kind: "architecture", agentId: "architect", elementIds: els.map((e) => e.id!), version: 2, proposalId: "p", updatedAt: 0 }] } as unknown as RoomState;
  const p = buildPrompt(agentById("architect"), room, [], { x: 1000, y: 0 }, [], lean);
  assert.match(p, /Drawing d1 "Backend" v2: \{"nodes":\[\{"id":"n1","label":"Web","shape":"box"\},\{"id":"n2","label":"API","shape":"db"\}\],"edges":\[\{"from":"n1","to":"n2","label":"calls"\}\]\}/);
  assert.doesNotMatch(p, /Origin|@\d/);
  assert.match(buildPrompt(agentById("architect"), room, [], { x: 1000, y: 0 }), /Origin: x=1000/, "full mode unchanged");
});

const sketch = LEAN.sketcher;
const SCREEN = { device: "desktop", components: [{ type: "header", label: "Billing" }, { type: "tabs", items: ["Plans", 7, " Invoices "] }, { type: "carousel" }, { type: "button", label: "Upgrade" }] };

test("#229 a component reply becomes a wireframe; an unusable one is null so it is retried", () => {
  const out = sketch.parse("```json\n" + JSON.stringify({ revises: "d2", title: "Billing", summary: "S", basedOn: ["u1"], ...SCREEN }) + "\n```");
  assert.ok(out?.type === "drawing");
  assert.deepEqual({ ...out.drawing, elements: [] }, { revises: "d2", kind: "mockup", title: "Billing", summary: "S", basedOn: ["u1"], elements: [] });
  assert.deepEqual(screenFromElements(out.drawing.elements), { device: "desktop", components: [{ type: "header", label: "Billing" }, { type: "tabs", items: ["Plans", "Invoices"] }, { type: "button", label: "Upgrade" }] },
    "unknown types and non-text items are dropped, text is trimmed");
  assert.equal(sketch.parse("not json"), null);
  assert.equal(sketch.parse(JSON.stringify({ title: "T", components: [{ type: "header" }] })), null, "fewer than 2 components");
  assert.equal(sketch.parse(JSON.stringify({ ...SCREEN, title: "" })), null);
  assert.deepEqual(sketch.parse('{"none":true}'), { type: "none" });
  assert.match(sketch.system, /^You are Sketcher/);
});

test("#229 a revision: the Sketcher gets its drawing back as a component tree and its reply redraws it", () => {
  const first = sketch.parse(JSON.stringify({ title: "Login", device: "mobile", components: [{ type: "input", label: "Email" }, { type: "button", label: "Sign in" }] }));
  assert.ok(first?.type === "drawing");
  const els = placeElements(first.drawing.elements, { x: 1000, y: 0 }, "sketcher-1");
  const room = { transcript: [], notes: [], proposals: [], canvas: els, drawings: [{ id: "d1", title: "Login", kind: "mockup", agentId: "sketcher", elementIds: els.map((e) => e.id!), version: 1, proposalId: "p", updatedAt: 0 }] } as unknown as RoomState;
  const p = buildPrompt(agentById("sketcher"), room, [], { x: 1000, y: 0 }, [], sketch);
  const tree = '{"device":"mobile","components":[{"type":"input","label":"Email"},{"type":"button","label":"Sign in"}]}';
  assert.ok(p.includes(`Drawing d1 "Login" v1: ${tree}`), p);
  assert.doesNotMatch(p, /Origin|"x":/);
  const next = sketch.parse(JSON.stringify({ revises: "d1", title: "Login", ...JSON.parse(tree) }));
  assert.ok(next?.type === "drawing");
  assert.deepEqual(next.drawing.elements, first.drawing.elements, "the same tree redraws the same screen");
});
