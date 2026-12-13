import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRooms } from "./room.ts";
import { createJsonRoomStore } from "./persist/rooms.ts";
import { createRoutes } from "./routes.ts";
import { privacyActions, serverRetentionDays } from "./privacy.ts";
import { json, type Joined } from "./testing.ts";
import type { RoomState } from "../src/shared/contract.ts";

async function start() {
  const removed: string[] = [];
  const rooms = createRooms({ beforeRemove: (id) => removed.push(id) });
  const routes = createRoutes({ rooms });
  const server = createServer((req, res) => void routes(req, res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (path: string, body: { participantId?: string; [k: string]: unknown }) => fetch(base + path, {
    method: "POST", body: JSON.stringify(body),
    headers: { "content-type": "application/json", "x-overhear-key": (body.participantId && rooms.keyOf(body.participantId)) || "" },
  });
  const room = rooms.createRoom("t");
  const r = `/api/rooms/${room.id}`;
  const host = await json<Joined>(await post(`${r}/join`, { name: "Ana" }));
  const guest = await json<Joined>(await post(`${r}/join`, { name: "Ben" }));
  const stop = () => { server.closeAllConnections(); server.close(); };
  return { rooms, base, post, room, r, host, guest, removed, stop };
}

test("without consent a person can view but not listen or speak; consenting opens both", async () => {
  const { base, post, r, guest, stop } = await start();
  try {
    assert.equal((await fetch(base + r)).status, 200);
    const listen = await post(`${r}/listening`, { participantId: guest.id, listening: true });
    assert.equal(listen.status, 403);
    assert.match((await json<{ error: string }>(listen)).error, /accept/);
    assert.equal((await post(`${r}/utterances`, { participantId: guest.id, text: "hi" })).status, 403);
    assert.equal((await post(`${r}/listening`, { participantId: guest.id, listening: false })).status, 204);
    assert.equal((await post(`${r}/consent`, { participantId: guest.id })).status, 204);
    assert.equal((await post(`${r}/listening`, { participantId: guest.id, listening: true })).status, 204);
    assert.equal((await post(`${r}/utterances`, { participantId: guest.id, text: "hi" })).status, 200);
    const state = await json<RoomState>(await fetch(base + r));
    assert.ok(state.participants.find((p) => p.id === guest.id)!.consentedAt);
  } finally { stop(); }
});

test("consent needs the person's own key", async () => {
  const { base, r, guest, stop } = await start();
  try {
    const res = await fetch(`${base}${r}/consent`, { method: "POST", body: JSON.stringify({ participantId: guest.id }), headers: { "x-overhear-key": "wrong" } });
    assert.equal(res.status, 403);
  } finally { stop(); }
});

test("retention starts at the server's default and only the host can lower it within range", async () => {
  const { rooms, room, post, r, host, guest, stop } = await start();
  try {
    assert.equal(room.retentionDays, serverRetentionDays());
    assert.equal((await post(`${r}/privacy`, { participantId: guest.id, retentionDays: 7 })).status, 403);
    assert.equal((await post(`${r}/privacy`, { participantId: host.id, retentionDays: 0 })).status, 400);
    assert.equal((await post(`${r}/privacy`, { participantId: host.id, retentionDays: serverRetentionDays() + 1 })).status, 400);
    assert.equal((await post(`${r}/privacy`, { participantId: host.id, retentionDays: 7 })).status, 204);
    assert.equal(rooms.get(room.id)!.retentionDays, 7);
  } finally { stop(); }
});

test("the host wipes the transcript; proposals keep their drawings but lose what was said", async () => {
  const { rooms, room, post, r, host, guest, stop } = await start();
  try {
    const u = rooms.addUtterance(room.id, "Ana", "let's build a desk finder", host.id);
    rooms.setBuild(room.id, { brief: `Ana: ${u.text}` });
    rooms.addProposal(room.id, { agentId: "sketcher", kind: "mockup", title: "Desk", summary: "s", elements: [], notes: [], basedOn: [u.id] });
    assert.equal((await post(`${r}/delete`, { participantId: guest.id, what: "transcript" })).status, 403);
    assert.equal((await post(`${r}/delete`, { participantId: host.id, what: "everything" })).status, 400);
    assert.equal((await post(`${r}/delete`, { participantId: host.id, what: "transcript" })).status, 204);
    const after = rooms.get(room.id)!;
    assert.deepEqual(after.transcript, []);
    assert.deepEqual(after.proposals.map((p) => [p.title, p.basedOn]), [["Desk", []]]);
    assert.equal(after.build.brief, undefined);
    // An agent turn that read the transcript before the wipe can't bring the line back.
    rooms.addProposal(room.id, { agentId: "architect", kind: "flow", title: "Late", summary: "s", elements: [], notes: [], basedOn: [u.id, u.text] });
    assert.deepEqual(rooms.get(room.id)!.proposals.at(-1)!.basedOn, []);
  } finally { stop(); }
});

test("a failing beforeRemove keeps the room so the delete can be retried", () => {
  let fail = true;
  const rooms = createRooms({ beforeRemove: () => { if (fail) throw new Error("disk busy"); } });
  const room = rooms.createRoom();
  assert.throws(() => rooms.removeRoom(room.id), /disk busy/);
  assert.ok(rooms.get(room.id));
  fail = false;
  rooms.removeRoom(room.id);
  assert.equal(rooms.get(room.id), undefined);
});

test("deleting the room tells open streams, closes them, forgets keys and calls the store hook", async () => {
  const { rooms, base, room, post, r, host, removed, stop } = await start();
  try {
    const res = await fetch(`${base}${r}/events?participantId=${host.id}`);
    const reader = res.body!.getReader();
    await reader.read(); // initial state
    assert.equal((await post(`${r}/delete`, { participantId: host.id, what: "room" })).status, 204);
    let text = "";
    for (let c = await reader.read(); !c.done; c = await reader.read()) text += new TextDecoder().decode(c.value);
    assert.match(text, /event: deleted\n/);
    assert.equal(rooms.get(room.id), undefined);
    assert.equal(rooms.keyOf(host.id), undefined);
    assert.deepEqual(removed, [room.id]);
    assert.equal((await fetch(base + r)).status, 404);
  } finally { stop(); }
});

test("deleting a saved room leaves no data/rooms files, even with a save pending", () => {
  const dir = mkdtempSync(join(tmpdir(), "overhear-del-"));
  try {
    const rooms = createRooms({ store: createJsonRoomStore(dir, () => {}), saveDelayMs: 60_000 });
    const room = rooms.createRoom(), keep = rooms.createRoom();
    const ana = rooms.join(room.id, "Ana"), anaKey = rooms.keyOf(ana.id);
    rooms.flush();
    assert.deepEqual(readdirSync(dir).filter((n) => n.startsWith(room.id)).sort(), [`${room.id}.json`, `${room.id}.keys.json`]);
    rooms.addNotes(room.id, []); // a save is now pending
    rooms.removeRoom(room.id);
    rooms.flush();
    assert.deepEqual(readdirSync(dir).filter((n) => n.startsWith(room.id)), []);
    assert.ok(readdirSync(dir).includes(`${keep.id}.json`));
    assert.equal(rooms.keyMatches(ana.id, anaKey), false);
    assert.equal(createRooms({ store: createJsonRoomStore(dir, () => {}) }).get(room.id), undefined);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a transcript wipe is on disk before it answers: a crash right after doesn't bring the lines back", () => {
  const dir = mkdtempSync(join(tmpdir(), "overhear-wipe-"));
  try {
    const rooms = createRooms({ store: createJsonRoomStore(dir, () => {}), saveDelayMs: 60_000 });
    const room = rooms.createRoom("t");
    const ana = rooms.join(room.id, "Ana");
    rooms.addUtterance(room.id, "Ana", "a secret line", ana.id);
    rooms.flush(); // the line is on disk
    rooms.addUtterance(room.id, "Ana", "another", ana.id);
    privacyActions(rooms, () => ana.id).delete(room.id, { what: "transcript" });
    // No flush, no shutdown hook: a fresh server on the same folder.
    const back = createRooms({ store: createJsonRoomStore(dir, () => {}) }).get(room.id)!;
    assert.deepEqual(back.transcript, []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
