import { test } from "node:test";
import assert from "node:assert/strict";
import { createRooms } from "../room.ts";
import { createInMemoryGraph } from "./inMemory.ts";
import { createMemorySync, names } from "./sync.ts";
import type { Note, RoomRepo } from "../../src/shared/contract.ts";

const repo: RoomRepo = { url: "https://github.com/o/shop", fullName: "o/shop", branch: "main", status: "ready", at: 1,
  map: { nodes: [{ id: "pay", kind: "service", label: "Payments" }, { id: "db", kind: "datastore", label: "Postgres" }], edges: [], languages: [], entryPoints: [] } };
const note = (id: string, kind: Note["kind"], text: string, at = 1): Note => ({ id, kind, text, at });
const tick = () => new Promise((r) => setTimeout(r, 5));

function setup() {
  const store = createInMemoryGraph();
  const memory = createMemorySync({ store, team: "acme", delayMs: 0, log: (e) => { throw e; } });
  const rooms = createRooms({ onChange: memory.onChange });
  const settle = async () => { await tick(); await memory.idle(); };
  return { store, memory, rooms, settle };
}

test("names matches whole words, case ignored, and skips tiny labels", () => {
  assert.deepEqual([names("Move payments on", "Payments"), names("Prepayments", "Payments"), names("ui work", "UI")], [true, false, false]);
});

test("a room's notes, repo and parts write through; transcript and names never do", async () => {
  const { store, rooms, settle } = setup();
  const room = rooms.createRoom("Kickoff");
  const p = rooms.join(room.id, "Ada Lovelace");
  rooms.addUtterance(room.id, "Ada Lovelace", "secret plan: payments via Stripe", p.id);
  rooms.setRepo(room.id, repo);
  rooms.addNotes(room.id, [note("n1", "decision", "Payments go through Stripe"), note("n2", "question", "Which bank?"), note("n3", "todo", "Index Postgres")]);
  await settle();
  const about = await store.match("acme", { edge: "ABOUT", to: { where: { label: "Payments" } } });
  assert.deepEqual(about.map((m) => m.from.props.text), ["Payments go through Stripe"]);
  assert.equal((await store.match("acme", { from: { kind: "Todo" }, edge: "ABOUT" }))[0].to.props.label, "Postgres");
  const all = JSON.stringify(await store.neighbors("acme", `room:${room.id}`, 3));
  assert.ok(!all.includes("secret plan") && !all.includes("Ada") && !all.includes("Which bank"));
});

test("an edited or removed note changes the graph too", async () => {
  const { store, rooms, settle } = setup();
  const room = rooms.createRoom("R");
  const p = rooms.join(room.id, "A");
  rooms.addNotes(room.id, [note("n1", "decision", "Use Go"), note("n2", "idea", "Dark mode")]);
  await settle();
  rooms.editNote(room.id, "n1", p.id, { text: "Use Rust" });
  rooms.editNote(room.id, "n2", p.id, { remove: true });
  await settle();
  const left = await store.match("acme", { edge: "DECIDED_IN" });
  assert.deepEqual(left.map((m) => m.from.props.text), ["Use Rust"]);
});

test("the Architect hears what earlier rooms decided about the repo's parts, capped", async () => {
  const { memory, rooms, settle } = setup();
  const before = rooms.createRoom("Payments review");
  rooms.setRepo(before.id, repo);
  rooms.addNotes(before.id, [note("old", "decision", "Payments retry webhooks three times", Date.UTC(2026, 11, 1)),
    ...Array.from({ length: 40 }, (_, i) => note(`x${i}`, "decision", `Payments rule ${i} ${"x".repeat(60)}`, i))]);
  const now = rooms.createRoom("Today");
  rooms.addNotes(now.id, [note("mine", "decision", "Payments in this room")]);
  rooms.setRepo(now.id, repo);
  await settle();
  const ctx = memory.context(now.id);
  assert.match(ctx[0], /decided before/);
  assert.match(ctx[1], /Payments retry webhooks three times \(about .+; "Payments review", 2026-12-01\)/);
  assert.ok(!ctx.join("\n").includes("in this room"));
  assert.ok(ctx.join("\n").length <= 1500);
  // A change in one room reaches the other's next turn, though the other room itself didn't change.
  const p = rooms.join(before.id, "A");
  rooms.editNote(before.id, "old", p.id, { remove: true });
  await settle();
  assert.ok(!memory.context(now.id).join("\n").includes("three times"));
  assert.match(memory.context(before.id).join("\n"), /Payments in this room/);
});

test("a failed write is retried on the room's next change, even if nothing graph-worthy changed", async () => {
  const store = createInMemoryGraph(), up = store.upsertNodes, logged: unknown[] = [];
  let down = true; store.upsertNodes = (n) => down ? Promise.reject(new Error("neo4j down")) : up(n);
  const memory = createMemorySync({ store, team: "acme", delayMs: 0, log: (e) => logged.push(e) });
  const rooms = createRooms({ onChange: memory.onChange });
  const room = rooms.createRoom("R");
  rooms.addNotes(room.id, [note("n1", "decision", "Use Go")]);
  await tick(); await memory.idle();
  down = false; rooms.addUtterance(room.id, "x", "anything");
  await tick(); await memory.idle();
  assert.equal(logged.length, 1);
  assert.equal((await store.match("acme", { edge: "DECIDED_IN" })).length, 1);
});

test("rooms reusing note ids or map ids keep their own notes and labels", async () => {
  const { store, rooms, settle } = setup();
  const a = rooms.createRoom("A"), b = rooms.createRoom("B");
  rooms.setRepo(a.id, repo);
  rooms.setRepo(b.id, { ...repo, map: { ...repo.map!, nodes: [{ id: "pay", kind: "service", label: "Gateway" }] } });
  rooms.addNotes(a.id, [note("r1-n1", "decision", "Payments need a queue")]);
  rooms.addNotes(b.id, [note("r1-n1", "decision", "Gateway rate limits")]);
  await settle();
  const about = await store.match("acme", { from: { kind: "Decision" }, edge: "ABOUT" });
  assert.deepEqual(about.map((m) => `${m.from.props.text} -> ${m.to.props.label}`).sort(), ["Gateway rate limits -> Gateway", "Payments need a queue -> Payments"]);
});

test("deleting a room (#119 beforeRemove) takes its Room node, notes and edges out of the graph", async () => {
  const store = createInMemoryGraph(), memory = createMemorySync({ store, team: "acme", delayMs: 0 });
  const rooms = createRooms({ onChange: memory.onChange, beforeRemove: (id) => void memory.forget(id) });
  const room = rooms.createRoom("Gone");
  rooms.addNotes(room.id, [note("n1", "decision", "Use Go")]);
  await tick(); await memory.idle();
  rooms.removeRoom(room.id);
  await memory.idle();
  assert.deepEqual(await store.match("acme", { edge: "DECIDED_IN" }), []);
  assert.deepEqual((await store.neighbors("acme", `room:${room.id}`, 1)).nodes, []);
});

test("a deleted room leaves the graph even if the store was down: retried, and pruned at the next start", async () => {
  const store = createInMemoryGraph(), remove = store.removeRoom.bind(store);
  let down = false; store.removeRoom = (t, id) => down ? Promise.reject(new Error("down")) : remove(t, id);
  const memory = createMemorySync({ store, team: "acme", delayMs: 0, retryMs: 1, log: () => {} });
  const rooms = createRooms({ onChange: memory.onChange });
  const [a, b] = [rooms.createRoom("A"), rooms.createRoom("B")];
  rooms.addNotes(a.id, [note("n1", "decision", "Use Go")]); rooms.addNotes(b.id, [note("n2", "decision", "Use Rust")]);
  await tick(); await memory.idle();
  down = true; void memory.forget(a.id); await tick();
  down = false; await tick(); await memory.idle();
  assert.deepEqual((await store.match("acme", { edge: "DECIDED_IN" })).map((m) => m.from.props.text), ["Use Rust"]);
  await createMemorySync({ store, team: "acme" }).prune([]); // B was deleted while this server was down
  assert.deepEqual(await store.match("acme", { edge: "DECIDED_IN" }), []);
});

test("forgetting a deleted room removes its Room node, notes and edges, keeping the shared repo", async () => {
  const { store, memory, rooms, settle } = setup();
  const room = rooms.createRoom("Doomed");
  rooms.setRepo(room.id, repo);
  rooms.addNotes(room.id, [note("n1", "decision", "Payments via Stripe")]);
  await settle();
  await memory.forget(room.id);
  assert.deepEqual((await store.neighbors("acme", `room:${room.id}`, 1)).nodes, []);
  assert.deepEqual(await store.match("acme", { edge: "ABOUT" }), []);
  assert.equal((await store.neighbors("acme", "repo:o/shop", 1)).nodes.length, 4); // the repo, its team and its two parts
  assert.deepEqual(memory.context(room.id), []);
});
