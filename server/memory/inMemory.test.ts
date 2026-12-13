import { test } from "node:test";
import assert from "node:assert/strict";
import { createInMemoryGraph } from "./inMemory.ts";
import type { GraphNode } from "./ports.ts";

const n = (id: string, kind: GraphNode["kind"], props: GraphNode["props"] = {}, team = "t1"): GraphNode => ({ team, id, kind, props });

async function seeded() {
  const g = createInMemoryGraph();
  await g.upsertNodes([n("room:A", "Room", { title: "Kickoff" }), n("repo:o/r", "Repo"), n("component:o/r:pay", "Component", { label: "Payments" }),
    n("note:1", "Decision", { text: "Use Stripe", at: 1, room: "A" }), n("note:2", "Decision", { text: "Retry webhooks", at: 2, room: "A" })]);
  await g.upsertEdges([
    { team: "t1", from: "note:1", to: "room:A", kind: "DECIDED_IN" }, { team: "t1", from: "note:2", to: "room:A", kind: "DECIDED_IN" },
    { team: "t1", from: "note:1", to: "component:o/r:pay", kind: "ABOUT" }, { team: "t1", from: "note:2", to: "component:o/r:pay", kind: "ABOUT" },
    { team: "t1", from: "repo:o/r", to: "component:o/r:pay", kind: "OWNS" }]);
  return g;
}

test("match finds decisions about a component, newest first", async () => {
  const g = await seeded();
  const m = await g.match("t1", { from: { kind: "Decision" }, edge: "ABOUT", to: { where: { label: "Payments" } } });
  assert.deepEqual(m.map((x) => x.from.props.text), ["Retry webhooks", "Use Stripe"]);
  assert.equal((await g.match("t1", { edge: "ABOUT" }, 1)).length, 1);
});

test("upserts replace by id, and edges to missing nodes are skipped", async () => {
  const g = await seeded();
  await g.upsertNodes([n("note:1", "Decision", { text: "Use Adyen", at: 1, room: "A" })]);
  await g.upsertEdges([{ team: "t1", from: "note:1", to: "nowhere", kind: "ABOUT" }]);
  const m = await g.match("t1", { from: { id: "note:1" }, edge: "ABOUT" });
  assert.deepEqual(m.map((x) => [x.from.props.text, x.to.id]), [["Use Adyen", "component:o/r:pay"]]);
});

test("teams never see each other's graph", async () => {
  const g = await seeded();
  assert.deepEqual(await g.match("t2", { edge: "ABOUT" }), []);
  assert.deepEqual((await g.neighbors("t2", "room:A", 3)).nodes, []);
});

test("neighbors walks both directions up to depth", async () => {
  const g = await seeded();
  const one = await g.neighbors("t1", "room:A", 1);
  assert.deepEqual(one.nodes.map((x) => x.id).sort(), ["note:1", "note:2", "room:A"]);
  const two = await g.neighbors("t1", "room:A", 2);
  assert.ok(two.nodes.some((x) => x.id === "component:o/r:pay"));
  assert.ok(two.edges.some((e) => e.kind === "ABOUT"));
});

test("removeRoom deletes the room, its nodes and their edges, but keeps shared repos and components", async () => {
  const g = await seeded();
  await g.removeRoom("t1", "A");
  assert.deepEqual(await g.match("t1", { edge: "ABOUT" }), []);
  assert.deepEqual(await g.match("t1", { edge: "DECIDED_IN" }), []);
  assert.deepEqual((await g.neighbors("t1", "repo:o/r", 1)).nodes.map((x) => x.id).sort(), ["component:o/r:pay", "repo:o/r"]);
});
