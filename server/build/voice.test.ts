import { test } from "node:test";
import assert from "node:assert/strict";
import type { AgentStatus, Proposal, RoomState, Utterance } from "../../src/shared/contract.ts";
import { addressedTo } from "../../src/shared/contract.ts";
import { createRooms } from "../room.ts";
import { createEngineer } from "./voice.ts";

function setup(status: RoomState["build"]["status"] = "live", why?: string) {
  const room = { participants: [{ id: "ana" }], build: { status } } as unknown as RoomState;
  const agents: string[] = [], changes: string[] = [], cards: Omit<Proposal, "id" | "status" | "votes" | "createdAt">[] = [], strip: AgentStatus[] = [];
  let builds = 0;
  const eng = createEngineer({
    rooms: { get: () => room, addProposal: (_r, p) => { cards.push(p); return { ...p, id: "p1", status: "pending", votes: {}, createdAt: 0 }; }, setAgent: (_r, s) => void strip.push(s) },
    steer: { change: (_r, _p, t) => void changes.push(t) },
    build: async () => { builds++; }, refusal: () => why,
  });
  const c = eng.route({ onUtterance: (_r, u) => void agents.push(u.text), nudge: () => true });
  const say = (text: string, extra: Partial<Utterance> = {}) =>
    c.onUtterance("r", { id: "u1", speakerId: "ana", speakerName: "Ana", text, at: 0, directive: !!addressedTo(text), ignored: false, ...extra });
  return { room, agents, changes, cards, strip, say, eng, builds: () => builds };
}

test("#212: Engineer and its variants change the live app and never reach the drawing agents", () => {
  const t = setup();
  t.say("Engineer, make it dark"); t.say("hey engineer add a price filter"); t.say("Engineers: bigger buttons");
  assert.deepEqual(t.changes, ["make it dark", "add a price filter", "bigger buttons"]);
  assert.deepEqual(t.agents, []);
});

test("#212: Helper, make it dark with a live build goes to the drawing agents, not the build", () => {
  const t = setup();
  t.say("Helper, make it dark"); t.say("hey helpers add a timeline");
  assert.deepEqual(t.changes, []);
  assert.deepEqual(t.agents, ["Helper, make it dark", "hey helpers add a timeline"]);
});

test("#212: a name mid-sentence triggers nothing: it is ordinary talk for the agents", () => {
  const t = setup();
  t.say("we need an engineer for this");
  assert.deepEqual([t.changes, t.agents], [[], ["we need an engineer for this"]]);
});

test("#212: Engineer lines that can't act are dropped: a change with no build yet, muted, or someone not in the room", () => {
  const idle = setup("idle"); idle.say("Engineer, make it dark");
  assert.deepEqual([idle.changes, idle.agents, idle.cards], [[], [], []]);
  const t = setup();
  t.say("Engineer, build it", { ignored: true }); t.say("Engineer, make it dark", { speakerId: "replay" }); t.say("Engineer,");
  assert.deepEqual([t.changes, t.agents, t.cards], [[], [], []]);
});

test("#213: Engineer, build it / deploy it proposes a build card instead of building", () => {
  for (const ask of ["Engineer, build it", "hey engineer, deploy it now please", "Engineer: ship it!"]) {
    const t = setup("idle");
    t.say(ask);
    assert.equal(t.builds(), 0);
    assert.deepEqual(t.cards.map((p) => [p.agentId, p.kind, p.title, p.elements.length, p.basedOn]), [["engineer", "build", "Build the app", 0, ["u1"]]]);
    assert.deepEqual([t.strip.at(-1)?.state, t.strip.at(-1)?.task], ["waiting", "Waiting for approval: Build the app"]);
  }
});

test("#213: a capped room (or one already building) gets no card, and the Engineer says why", () => {
  const capped = setup("idle", "This room has used its 20 builds.");
  capped.say("Engineer, build it");
  assert.deepEqual(capped.cards, []);
  assert.equal(capped.strip.at(-1)?.task, "Can't build: This room has used its 20 builds.");
  const busy = setup("building");
  busy.say("Engineer, build it");
  assert.deepEqual([busy.cards, busy.strip.at(-1)?.task], [[], "Can't build: a build is already running"]);
});

test("#213: approving the card (room approval rule) starts the build; rejecting it does nothing else", async () => {
  let built = 0, refuse = false;
  const rooms = createRooms({ onApproved: (id, p) => eng.onApproved(id, p) });
  const eng = createEngineer({ rooms, steer: { change: () => {} }, refusal: () => undefined,
    build: () => { if (refuse) throw new Error("This room has used its 20 builds."); built++; return Promise.resolve(); } });
  const room = rooms.createRoom("t"); const host = rooms.join(room.id, "Ana"); const ben = rooms.join(room.id, "Ben");
  const card = () => { eng.route({ onUtterance: () => {}, nudge: () => true }).onUtterance(room.id, rooms.addUtterance(room.id, "Ben", "Engineer, build it", ben.id)); return room.proposals.at(-1)!; };
  const p1 = card();
  rooms.vote(room.id, p1.id, ben.id, "approve"); await Promise.resolve();
  assert.equal(built, 0, "host mode: Ben's vote alone doesn't decide");
  rooms.vote(room.id, p1.id, host.id, "reject"); await Promise.resolve();
  assert.deepEqual([p1.status, built, room.canvas.length], ["rejected", 0, 0]);
  const p2 = card();
  rooms.vote(room.id, p2.id, host.id, "approve"); await Promise.resolve();
  assert.deepEqual([p2.status, built], ["approved", 1]);
  refuse = true; // capped between the card and the vote: the Engineer says why instead
  const p3 = card();
  rooms.vote(room.id, p3.id, host.id, "approve"); await Promise.resolve();
  assert.equal(built, 1);
  assert.equal(room.agents.find((a) => a.id === "engineer")?.task, "Can't build: This room has used its 20 builds.");
});
