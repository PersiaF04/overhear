import { test } from "node:test";
import assert from "node:assert/strict";
import type { RoomState, Utterance } from "../../src/shared/contract.ts";
import { addressedTo } from "../../src/shared/contract.ts";
import { routeByName } from "./voice.ts";

function setup(status: RoomState["build"]["status"] = "live") {
  const room = { participants: [{ id: "ana" }], build: { status } } as unknown as RoomState;
  const agents: string[] = [], changes: string[] = [];
  const c = routeByName({ onUtterance: (_r, u) => void agents.push(u.text), nudge: () => true },
    { rooms: { get: () => room }, steer: { change: (_r, _p, t) => void changes.push(t) } });
  const say = (text: string, extra: Partial<Utterance> = {}) =>
    c.onUtterance("r", { id: "u", speakerId: "ana", speakerName: "Ana", text, at: 0, directive: !!addressedTo(text), ignored: false, ...extra });
  return { agents, changes, say };
}

test("Engineer and its variants change the live app and never reach the drawing agents", () => {
  const t = setup();
  t.say("Engineer, make it dark"); t.say("hey engineer add a price filter"); t.say("Engineers: bigger buttons");
  assert.deepEqual(t.changes, ["make it dark", "add a price filter", "bigger buttons"]);
  assert.deepEqual(t.agents, []);
});

test("Helper, make it dark with a live build goes to the drawing agents, not the build", () => {
  const t = setup();
  t.say("Helper, make it dark"); t.say("hey helpers add a timeline");
  assert.deepEqual(t.changes, []);
  assert.deepEqual(t.agents, ["Helper, make it dark", "hey helpers add a timeline"]);
});

test("a name mid-sentence triggers nothing: it is ordinary talk for the agents", () => {
  const t = setup();
  t.say("we need an engineer for this");
  assert.deepEqual(t.changes, []);
  assert.deepEqual(t.agents, ["we need an engineer for this"]);
});

test("Engineer lines that can't steer are dropped: no build yet, muted, or from someone not in the room", () => {
  const idle = setup("idle"); idle.say("Engineer, make it dark");
  assert.deepEqual([idle.changes, idle.agents], [[], []]);
  const t = setup();
  t.say("Engineer, make it dark", { ignored: true }); t.say("Engineer, make it dark", { speakerId: "replay" }); t.say("Engineer,");
  assert.deepEqual([t.changes, t.agents], [[], []]);
});
