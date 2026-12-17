import { test } from "node:test";
import assert from "node:assert/strict";
import { createRooms, RoomError } from "./room.ts";
import type { Utterance } from "../src/shared/contract.ts";

function setup() {
  let n = 0;
  const rooms = createRooms({ now: () => 1000, id: (k) => (k === "room" ? "ROOM1" : `id${++n}`) });
  const room = rooms.createRoom("t");
  const a = rooms.join(room.id, "Ana");
  const b = rooms.join(room.id, "Ben");
  // Only build cards wait for votes; drawings land as they are made.
  const propose = (agentId = "sketcher") => rooms.addProposal(room.id, {
    agentId, kind: "build", title: "x", summary: "s", basedOn: [],
    elements: [{ type: "rectangle", x: 0, y: 0 }], notes: [{ id: "n1", kind: "idea", text: "i", at: 1 }],
  });
  return { rooms, room, a, b, propose };
}

test("first joiner is host, colours differ, agents start idle", () => {
  const { room, a, b } = setup();
  assert.equal(room.hostId, a.id);
  assert.notEqual(a.color, b.color);
  assert.deepEqual(room.agents.map((x) => [x.name, x.state]), [["Scribe", "idle"], ["Sketcher", "idle"], ["Architect", "idle"]]);
});

test("host mode: only the host's vote decides and approval lands on canvas and notes", () => {
  const { rooms, room, a, b, propose } = setup();
  const p = propose();
  assert.equal(rooms.vote(room.id, p.id, b.id, "approve").status, "pending");
  assert.equal(rooms.vote(room.id, p.id, a.id, "approve").status, "approved");
  assert.equal(room.canvas.length, 1);
  assert.equal(room.notes.length, 1);
});

test("everyone mode: all listeners must approve, any reject rejects", () => {
  const { rooms, room, a, b, propose } = setup();
  rooms.setApprovalMode(room.id, a.id, "everyone");
  rooms.setListening(room.id, a.id, true);
  rooms.setListening(room.id, b.id, true);
  const p = propose();
  assert.equal(rooms.vote(room.id, p.id, a.id, "approve").status, "pending");
  assert.equal(rooms.vote(room.id, p.id, b.id, "approve").status, "approved");
  const q = propose("architect");
  assert.equal(rooms.vote(room.id, q.id, b.id, "reject").status, "rejected");
  assert.equal(room.canvas.length, 1);
});

test("everyone mode with no listeners falls back to the host", () => {
  const { rooms, room, a, propose } = setup();
  rooms.setApprovalMode(room.id, a.id, "everyone");
  assert.equal(rooms.vote(room.id, propose().id, a.id, "approve").status, "approved");
});

test("a drawing lands on canvas and notes at once, with no vote", () => {
  const { rooms, room } = setup();
  const p = rooms.addProposal(room.id, { agentId: "sketcher", kind: "mockup", title: "x", summary: "s", basedOn: [],
    elements: [{ type: "rectangle", x: 0, y: 0 }], notes: [{ id: "n1", kind: "idea", text: "i", at: 1 }] });
  assert.equal(p.status, "approved");
  assert.equal(room.canvas.length, 1);
  assert.equal(room.notes.length, 1);
  assert.equal(room.drawings!.length, 1);
});

test("only the host can change settings", () => {
  const { rooms, room, b } = setup();
  assert.throws(() => rooms.setApprovalMode(room.id, b.id, "everyone"), (e: unknown) => e instanceof RoomError && e.status === 403);
});

test("a new proposal supersedes the same agent's pending one", () => {
  const { propose } = setup();
  const p1 = propose();
  const other = propose("architect");
  propose();
  assert.equal(p1.status, "superseded");
  assert.equal(other.status, "pending");
});

test("utterances flag directives, notify the coordinator and bump version", () => {
  const { rooms, room } = setup();
  const seen: Utterance[] = [];
  rooms.setCoordinator({ onUtterance: (_r, u) => seen.push(u), nudge: () => {} });
  let notified = 0;
  rooms.subscribe(room.id, () => notified++);
  const v = room.version;
  assert.equal(rooms.addUtterance(room.id, "Ana", "Helper, make it mobile").directive, true);
  assert.equal(rooms.addUtterance(room.id, "Ana", "we need help").directive, false);
  assert.equal(seen.length, 2);
  assert.equal(notified, 2);
  assert.equal(room.version, v + 2);
  for (let i = 0; i < 310; i++) rooms.addUtterance(room.id, "Ana", `l${i}`);
  assert.equal(room.transcript.length, 300);
});

test("a pending proposal settles when the last non-voter stops listening", () => {
  const { rooms, room, a, b, propose } = setup();
  rooms.setApprovalMode(room.id, a.id, "everyone");
  rooms.setListening(room.id, a.id, true);
  rooms.setListening(room.id, b.id, true);
  const p = propose();
  rooms.vote(room.id, p.id, a.id, "approve");
  assert.equal(p.status, "pending");
  rooms.setListening(room.id, b.id, false);
  assert.equal(p.status, "approved");
  assert.equal(room.canvas.length, 1);
});

test("a waiting agent goes back to listening once its proposal is decided", () => {
  const rooms = createRooms();
  const { id } = rooms.createRoom("t");
  const host = rooms.join(id, "Host");
  rooms.setAgent(id, { id: "sketcher", name: "Sketcher", role: "mockups", state: "waiting", task: "Waiting", updatedAt: 0 });
  const p = rooms.addProposal(id, { agentId: "sketcher", kind: "build", title: "Home", summary: "s", elements: [], notes: [], basedOn: [] });
  rooms.vote(id, p.id, host.id, "approve");
  const a = rooms.get(id)!.agents.find((x) => x.id === "sketcher")!;
  assert.equal(a.state, "listening");
  assert.equal(a.task, "Approved: Home");
});

test("setBuild merges the patch, bumps version and broadcasts", () => {
  const rooms = createRooms();
  const room = rooms.createRoom();
  let seen = 0;
  rooms.subscribe(room.id, () => { seen++; });
  const v = room.version;
  rooms.setBuild(room.id, { status: "building", step: "a" });
  rooms.setBuild(room.id, { step: "b" });
  assert.deepEqual(rooms.get(room.id)!.build, { status: "building", step: "b" });
  assert.equal(room.version, v + 2);
  assert.equal(seen, 2);
});

test("muting a voice marks past and new lines ignored; only the host mutes others", () => {
  const rooms = createRooms();
  const { id } = rooms.createRoom("t");
  const host = rooms.join(id, "Host");
  const sam = rooms.join(id, "Sam");
  rooms.addUtterance(id, "Sam", "before", sam.id);
  assert.throws(() => rooms.setMuted(id, sam.id, host.id, true), (e: RoomError) => e.status === 403);
  rooms.setMuted(id, host.id, sam.id, true);
  const after = rooms.addUtterance(id, "Sam", "after", sam.id);
  assert.equal(after.ignored, true);
  assert.ok(rooms.get(id)!.transcript.every((u) => u.ignored));
  rooms.setMuted(id, sam.id, sam.id, false);
  assert.ok(rooms.get(id)!.transcript.every((u) => !u.ignored));
});

test("notes: anyone in the room edits, re-files, prioritises and removes them", () => {
  const rooms = createRooms(); const r = rooms.createRoom("N"); const ana = rooms.join(r.id, "Ana");
  rooms.addNotes(r.id, [{ id: "n1", kind: "idea", text: "dark mode", at: 1 }]);
  const n = rooms.editNote(r.id, "n1", ana.id, { text: "dark mode by default", kind: "decision", priority: "high" })!;
  assert.deepEqual([n.text, n.kind, n.priority, n.editedBy], ["dark mode by default", "decision", "high", "Ana"]);
  assert.equal(rooms.editNote(r.id, "n1", ana.id, { priority: "normal" })!.priority, undefined);
  assert.throws(() => rooms.editNote(r.id, "n1", "stranger", { text: "x" }));
  assert.equal(rooms.editNote(r.id, "n1", ana.id, { remove: true }), null);
  assert.equal(rooms.get(r.id)!.notes.length, 0);
});

test("agents keep a short plain-words log of what they did", () => {
  const rooms = createRooms(); const r = rooms.createRoom("A");
  const set = (state: "listening" | "thinking" | "drawing", task?: string) => rooms.setAgent(r.id, { id: "sk", name: "Sketcher", role: "ui", state, task, updatedAt: 0 });
  set("listening"); set("listening"); set("thinking", "Reading the last few lines"); set("drawing", "Drawing the desk finder");
  rooms.addProposal(r.id, { agentId: "sk", kind: "mockup", title: "Desk finder", summary: "", elements: [], notes: [], basedOn: [] });
  assert.deepEqual(rooms.get(r.id)!.agents.find((a) => a.id === "sk")!.log!.map((l) => l.text),
    ["Listening", "Reading the last few lines", "Drawing the desk finder", 'Drew "Desk finder"']);
});

test("#93: drawings get ids and versions; a revision replaces its drawing in place", () => {
  const { rooms, room } = setup();
  const draw = (title: string, ids: string[], revises?: string) => rooms.addProposal(room.id, {
    agentId: "sketcher", kind: "mockup", title, summary: "s", basedOn: [], notes: [], revises,
    elements: ids.map((i) => ({ type: "rectangle", id: i, x: 0, y: 0 })),
    before: revises ? room.canvas.filter((e) => room.drawings!.find((d) => d.id === revises)!.elementIds.includes(e.id!)) : undefined,
  });
  draw("Home", ["a1", "a2"]);
  draw("Other", ["o1"]);
  assert.deepEqual(room.drawings!.map((d) => [d.id, d.title, d.version, d.elementIds]), [["d1", "Home", 1, ["a1", "a2"]], ["d2", "Other", 1, ["o1"]]]);
  const rev = draw("Home v2", ["b1", "b2", "b3"], "d1");
  assert.deepEqual(rev.before!.map((e) => e.id), ["a1", "a2"]);
  assert.equal(rev.status, "approved");
  assert.deepEqual(room.canvas.map((e) => e.id), ["o1", "b1", "b2", "b3"]);
  assert.deepEqual(room.drawings!.map((d) => [d.id, d.title, d.version, d.proposalId]), [["d1", "Home v2", 2, rev.id], ["d2", "Other", 1, room.drawings![1].proposalId]]);
});

test("#93: two revisions of one version: the first lands, the second is overtaken; elements without ids get one", () => {
  const { rooms, room } = setup();
  rooms.addProposal(room.id, { agentId: "architect", kind: "flow", title: "F", summary: "", basedOn: [], notes: [], elements: [{ type: "rectangle", x: 0, y: 0 }] });
  const d1 = room.drawings![0];
  assert.ok(d1.elementIds[0], "pushed element got an id");
  const before = room.canvas.slice();
  const first = rooms.addProposal(room.id, { agentId: "sketcher", kind: "mockup", title: "F2", summary: "", basedOn: [], notes: [], revises: "d1", before, elements: [{ type: "rectangle", id: "y", x: 0, y: 0 }] });
  const late = rooms.addProposal(room.id, { agentId: "architect", kind: "flow", title: "F3", summary: "", basedOn: [], notes: [], revises: "d1", before, elements: [{ type: "rectangle", id: "x", x: 0, y: 0 }] });
  assert.equal(first.status, "approved");
  assert.equal(late.status, "rejected");
  assert.equal(late.summary, "Overtaken by a newer version");
  assert.deepEqual([d1.version, room.canvas.map((e) => e.id)], [2, ["y"]]);
});

test("#93: a revision proposed against an outdated version is rejected on arrival", () => {
  const { rooms, room } = setup();
  rooms.addProposal(room.id, { agentId: "sketcher", kind: "mockup", title: "H", summary: "", basedOn: [], notes: [], elements: [{ type: "rectangle", id: "h", x: 0, y: 0 }] });
  const p = rooms.addProposal(room.id, { agentId: "sketcher", kind: "mockup", title: "H2", summary: "", basedOn: [], notes: [], revises: "d1", before: [], elements: [{ type: "rectangle", id: "k", x: 0, y: 0 }] });
  assert.deepEqual([p.status, p.summary, room.canvas.map((e) => e.id)], ["rejected", "Overtaken by a newer version", ["h"]]);
});

test("#189 review: a participant keeps at most 8 listening devices, dropping the oldest", () => {
  const rooms = createRooms();
  const room = rooms.createRoom("t");
  const ana = rooms.join(room.id, "Ana");
  for (let i = 0; i < 9; i++) rooms.setListening(room.id, ana.id, true, `d${i}`);
  rooms.setListening(room.id, ana.id, false, "d0");
  for (let i = 1; i < 8; i++) rooms.setListening(room.id, ana.id, false, `d${i}`);
  assert.equal(rooms.get(room.id)!.participants[0].listening, true, "d8 still listening");
  rooms.dropDevice(room.id, ana.id, "d8");
  assert.equal(rooms.get(room.id)!.participants[0].listening, false);
});
