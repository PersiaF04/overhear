import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createRooms, RoomError } from "./room.ts";
import { createRoutes } from "./routes.ts";
import { json, type Joined } from "./testing.ts";
import type { Participant } from "../src/shared/contract.ts";

function setup() {
  let n = 0;
  const rooms = createRooms({ now: () => 1000, id: (k) => (k === "room" ? "ROOM1" : `id${++n}`) });
  const room = rooms.createRoom("t");
  const host = rooms.join(room.id, "Ana");
  const ben = rooms.join(room.id, "Ben");
  const spk = rooms.join(room.id, "Speaker 1", "shared-mic-speaker");
  rooms.setVoiceMatching(room.id, host.id, true); // #163: claims need it on
  return { rooms, room, host, ben, spk };
}
const status = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as RoomError).status; } return 200; };

test("#104: claiming a voice moves its past and future lines to the claimer; unclaim gives them back", () => {
  const { rooms, room, ben, spk } = setup();
  assert.equal(spk.kind, "shared-mic-speaker");
  assert.equal(ben.kind, undefined);
  rooms.addUtterance(room.id, spk.name, "first line", spk.id);
  rooms.setMuted(room.id, ben.id, ben.id, true);
  assert.equal(rooms.claimSpeaker(room.id, ben.id, spk.id, false, true).claimedBy, ben.id);
  const later = rooms.addUtterance(room.id, spk.name, "second line", spk.id);
  assert.deepEqual(room.transcript.map((u) => [u.speakerId, u.speakerName, u.voiceId, u.ignored]),
    [[ben.id, "Ben", spk.id, true], [ben.id, "Ben", spk.id, true]]);
  assert.equal(later.speakerId, ben.id);
  rooms.addUtterance(room.id, ben.name, "typed by Ben", ben.id);
  rooms.claimSpeaker(room.id, ben.id, spk.id, true);
  assert.equal(spk.claimedBy, undefined);
  assert.deepEqual(room.transcript.map((u) => [u.speakerId, u.voiceId, u.ignored]),
    [[spk.id, undefined, false], [spk.id, undefined, false], [ben.id, undefined, true]]);
});

test("#104: claim rules: people claim speakers, one claimer, claimer or host undo", () => {
  const { rooms, room, host, ben, spk } = setup();
  const other = rooms.join(room.id, "Speaker 2", "shared-mic-speaker");
  assert.equal(status(() => rooms.claimSpeaker(room.id, ben.id, host.id, false, true)), 400); // not a speaker
  assert.equal(status(() => rooms.claimSpeaker(room.id, other.id, spk.id, false, true)), 400); // a speaker can't claim
  assert.equal(status(() => rooms.claimSpeaker(room.id, ben.id, "nope", false, true)), 404);
  rooms.claimSpeaker(room.id, ben.id, spk.id, false, true);
  assert.equal(status(() => rooms.claimSpeaker(room.id, ben.id, spk.id, false, true)), 200); // again: no-op
  assert.equal(status(() => rooms.claimSpeaker(room.id, host.id, spk.id, false, true)), 409);
  const carl = rooms.join(room.id, "Carl");
  assert.equal(status(() => rooms.claimSpeaker(room.id, carl.id, spk.id, true)), 403);
  assert.equal(status(() => rooms.claimSpeaker(room.id, host.id, spk.id, true)), 200); // the host can undo
  assert.equal(spk.claimedBy, undefined);
});

test("#104: POST /speakers/:id/claim needs the claimer's key; join takes kind", async () => {
  const rooms = createRooms();
  const routes = createRoutes({ rooms });
  const server = createServer((req, res) => void routes(req, res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (path: string, body: Record<string, unknown>, key = "") =>
    fetch(base + path, { method: "POST", headers: { "content-type": "application/json", "x-overhear-key": key }, body: JSON.stringify(body) });
  try {
    const { id } = rooms.createRoom("t");
    const ana = await json<Joined>(await post(`/api/rooms/${id}/join`, { name: "Ana" }));
    const spk = await json<Joined>(await post(`/api/rooms/${id}/join`, { name: "Speaker 1", kind: "shared-mic-speaker" }));
    assert.equal(spk.kind, "shared-mic-speaker");
    assert.equal((await post(`/api/rooms/${id}/join`, { name: "x", kind: "robot" })).status, 400);
    const url = `/api/rooms/${id}/speakers/${spk.id}/claim`;
    assert.equal((await post(url, { participantId: ana.id })).status, 403); // no key
    const code = async (r: Promise<Response>) => { const res = await r; await res.arrayBuffer(); return res.status; };
    const matching = `/api/rooms/${id}/voice-matching`;
    assert.equal(await code(post(url, { participantId: ana.id, voiceConsent: true }, ana.key)), 403); // matching off (#163)
    assert.equal(await code(post(matching, { participantId: ana.id, on: "yes" }, ana.key)), 400);
    assert.equal(await code(post(matching, { participantId: spk.id, on: true }, spk.key)), 403); // not the host
    assert.equal(await code(post(matching, { participantId: ana.id, on: true }, ana.key)), 204);
    const refused = await post(url, { participantId: ana.id }, ana.key); // no voiceConsent
    assert.equal(refused.status, 400);
    assert.match((await json<{ error: string }>(refused)).error, /Agree to voice matching/);
    const res = await post(url, { participantId: ana.id, voiceConsent: true }, ana.key);
    assert.equal(res.status, 200);
    assert.equal((await json<Participant>(res)).claimedBy, ana.id);
    assert.equal((await post(`/api/rooms/NOPE/speakers/${spk.id}/claim`, { participantId: ana.id })).status, 404);
    assert.equal((await post(url, { participantId: ana.id, remove: true }, ana.key)).status, 204);
    assert.equal(rooms.get(id)!.participants.find((p) => p.id === spk.id)!.claimedBy, undefined);
  } finally { server.closeAllConnections(); server.close(); }
});

test("#104 review: muting a claimed voice still mutes its lines, past and future", () => {
  const { rooms, room, host, ben, spk } = setup();
  rooms.addUtterance(room.id, spk.name, "before", spk.id);
  rooms.claimSpeaker(room.id, ben.id, spk.id, false, true);
  rooms.addUtterance(room.id, ben.name, "typed", ben.id);
  rooms.setMuted(room.id, host.id, spk.id, true);
  rooms.addUtterance(room.id, spk.name, "after", spk.id);
  assert.deepEqual(room.transcript.map((u) => [u.text, u.speakerId, u.ignored]),
    [["before", ben.id, true], ["typed", ben.id, false], ["after", ben.id, true]]);
  rooms.setMuted(room.id, host.id, spk.id, false);
  assert.deepEqual(room.transcript.map((u) => u.ignored), [false, false, false]);
});

test("#163: claims need voice matching on and the claimer's consent; turning it off undoes every claim", () => {
  const { rooms, room, host, ben, spk } = setup();
  rooms.addUtterance(room.id, spk.name, "hello", spk.id);
  assert.equal(status(() => rooms.claimSpeaker(room.id, ben.id, spk.id)), 400); // no voice consent
  assert.equal(ben.voiceConsentAt, undefined);
  assert.equal(status(() => rooms.setVoiceMatching(room.id, ben.id, false)), 403); // only the host
  rooms.claimSpeaker(room.id, ben.id, spk.id, false, true);
  assert.equal(ben.voiceConsentAt, 1000);
  assert.equal(room.transcript[0].speakerId, ben.id);
  rooms.setVoiceMatching(room.id, host.id, false);
  assert.equal(room.voiceMatching, false);
  assert.equal(spk.claimedBy, undefined);
  assert.equal(room.transcript[0].speakerId, spk.id);
  assert.equal(status(() => rooms.claimSpeaker(room.id, ben.id, spk.id, false, true)), 403); // off: refused
  assert.equal(createRooms().createRoom("u").voiceMatching, undefined); // off by default
});

test("#163 review: a saved claim is ignored while matching is off; Shared mic can't be claimed", () => {
  const { rooms, room, host, ben, spk } = setup();
  rooms.claimSpeaker(room.id, ben.id, spk.id, false, true);
  room.voiceMatching = false; // as in a room saved before #163, with the claim still on disk
  assert.equal(rooms.addUtterance(room.id, spk.name, "hi", spk.id).speakerId, spk.id);
  rooms.setVoiceMatching(room.id, host.id, true);
  const mic = rooms.join(room.id, "Shared mic", "shared-mic-speaker");
  assert.equal(status(() => rooms.claimSpeaker(room.id, ben.id, mic.id, false, true)), 400);
});
