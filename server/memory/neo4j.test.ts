// Query building only: no live Neo4j, and neo4j-driver is never loaded.
import { test } from "node:test";
import assert from "node:assert/strict";
import { graphFromEnv, matchQuery, neighborsQueries, removeRoomQuery, upsertEdgesQueries, upsertNodesQueries } from "./neo4j.ts";
import type { EdgeKind, NodeKind } from "./ports.ts";

test("nodes upsert in one batch per kind, team-scoped, values as parameters", () => {
  const qs = upsertNodesQueries([{ team: "t", id: "note:1", kind: "Decision", props: { text: "x' DETACH DELETE n //" } },
    { team: "t", id: "note:2", kind: "Decision", props: {} }, { team: "t", id: "room:A", kind: "Room", props: { title: "R" } }]);
  assert.equal(qs.length, 2);
  assert.match(qs[0].cypher, /MERGE \(n:Memory \{team: r.team, id: r.id\}\).*n:Decision$/);
  assert.ok(!qs[0].cypher.includes("DETACH"));
  assert.equal((qs[0].params.rows as unknown[]).length, 2);
});

test("unknown kinds are refused before they can reach a query", () => {
  assert.throws(() => upsertNodesQueries([{ team: "t", id: "x", kind: "Room) DETACH DELETE (n" as NodeKind, props: {} }]), /unknown node kind/);
  assert.throws(() => matchQuery("t", { edge: "OWNS]->() DELETE x//" as EdgeKind }), /unknown edge kind/);
});

test("edges MATCH both ends in the same team before MERGE", () => {
  const [q] = upsertEdgesQueries([{ team: "t", from: "note:1", to: "room:A", kind: "DECIDED_IN" }]);
  assert.match(q.cypher, /MATCH \(a:Memory \{team: r.team, id: r.from\}\), \(b:Memory \{team: r.team, id: r.to\}\) MERGE \(a\)-\[e:DECIDED_IN\]->\(b\)/);
  assert.deepEqual(q.params.rows, [{ team: "t", from: "note:1", to: "room:A", props: {} }]);
});

test("match turns filters into parameterised WHERE clauses, newest first, with a whole-number limit", () => {
  const q = matchQuery("acme", { from: { kind: "Decision" }, edge: "ABOUT", to: { id: "repo:o/r", where: { repo: "o/r" } } }, 12.7);
  assert.equal(q.cypher, "MATCH (a:Memory {team: $team})-[e:ABOUT]->(b:Memory {team: $team}) WHERE a.nodeKind IN $a_kinds AND b.id = $b_id " +
    "AND b[$b_k0] = $b_v0 RETURN a, e, b ORDER BY coalesce(a.at, 0) DESC LIMIT 12");
  assert.deepEqual(q.params, { team: "acme", a_kinds: ["Decision"], b_id: "repo:o/r", b_k0: "repo", b_v0: "o/r" });
  assert.match(matchQuery("acme", { edge: "OWNS" }, 1e9).cypher, /\}\) RETURN .* LIMIT 500$/);
});

test("neighbors caps depth at 5 and depth 0 returns just the node", () => {
  const [deep, between] = neighborsQueries("t", "room:A", 99);
  assert.match(deep.cypher, /\[\*1\.\.5\]/);
  assert.match(neighborsQueries("t", "room:A", 0)[0].cypher, /RETURN s, \[\] AS ms$/);
  assert.deepEqual(between(["a", "b"]).params, { team: "t", ids: ["a", "b"] });
});

test("removeRoom deletes the Room node and everything made from it, in that team only", () => {
  const q = removeRoomQuery("t", "ABCDE");
  assert.equal(q.cypher, "MATCH (n:Memory {team: $team}) WHERE n.id = $roomNode OR n.room = $room DETACH DELETE n");
  assert.deepEqual(q.params, { team: "t", room: "ABCDE", roomNode: "room:ABCDE" });
});

test("Neo4j is used only when all three settings are present", async () => {
  const mem = graphFromEnv({ OVERHEAR_NEO4J_URI: "neo4j+s://x.databases.neo4j.io", OVERHEAR_NEO4J_USER: "neo4j" });
  await mem.upsertNodes([{ team: "t", id: "room:A", kind: "Room", props: {} }]);
  assert.equal((await mem.neighbors("t", "room:A", 0)).nodes.length, 1); // in memory: no driver, no network
});
