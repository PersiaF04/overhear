import { test } from "node:test";
import assert from "node:assert/strict";
import type { RoomState } from "../../src/shared/contract.ts";
import { agentById, buildPrompt } from "./agents.ts";
import { layoutGraph } from "./graphLayout.ts";
import { LEAN } from "./lean.ts";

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
