// #94: joining while signed in links the participant, and a second device gets the same person and key.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createRooms } from "../room.ts";
import { createRoutes } from "../routes.ts";
import { json, type Joined } from "../testing.ts";
import type { MyRoom } from "../../src/shared/contract.ts";
import { createAuthRoutes, isAuthPath, signedIn, type Auth } from "./routes.ts";
import { createSessions } from "./session.ts";
import { createUsers } from "./users.ts";

async function serve(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "overhear-link-"));
  const sessions = createSessions("y".repeat(32)), users = createUsers(join(dir, "users.json"));
  const auth: Auth = { sessions, users, oauth: { providers: () => [], start: () => null, callback: async () => ({ location: "/", cookies: [] }) } };
  const rooms = createRooms();
  const routes = createRoutes({ rooms, signedIn: signedIn(auth) }), authRoutes = createAuthRoutes(auth, rooms);
  const server = createServer((req, res) => void (isAuthPath(req.url) ? authRoutes : routes)(req, res)).listen(0);
  t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;
  const ana = users.upsert({ provider: "github", subject: "1", name: "Ana" });
  const cookie = sessions.issue(ana.id).split(";")[0];
  const roomId = rooms.createRoom().id;
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { rooms, users, ana, cookie, roomId, post, get: (path: string) => fetch(base + path, { headers: { cookie } }) };
}

test("signed in: linked with the derived key; a second device is the same person with the same key", async (t) => {
  const { rooms, ana, cookie, roomId, post } = await serve(t);
  const laptop = await json<Joined>(await post(`/api/rooms/${roomId}/join`, { name: "Ana" }, { cookie }));
  assert.equal(laptop.userId, ana.id);
  const phone = await json<Joined>(await post(`/api/rooms/${roomId}/join`, { name: "Ana's phone" }, { cookie }));
  assert.deepEqual([phone.id, phone.key], [laptop.id, laptop.key]);
  assert.equal(rooms.get(roomId)!.participants.length, 1);
  const guest = await json<Joined>(await post(`/api/rooms/${roomId}/join`, { name: "Bo" }));
  assert.equal(guest.userId, undefined);
  assert.notEqual(guest.key, laptop.key);
  const mic = await json<Joined>(await post(`/api/rooms/${roomId}/join`, { name: "Speaker 1", kind: "shared-mic-speaker" }, { cookie }));
  assert.equal(mic.userId, undefined);
});

test("my key on another device acts as you; a wrong key doesn't", async (t) => {
  const { cookie, roomId, post, get } = await serve(t);
  const me = await json<Joined>(await post(`/api/rooms/${roomId}/join`, { name: "Ana" }, { cookie }));
  const { key } = await json<{ key: string }>(await post(`/api/me/rooms/${roomId}/key`, {}, { cookie }));
  assert.equal(key, me.key);
  const mute = (k: string) => post(`/api/rooms/${roomId}/mute`, { participantId: me.id, targetId: me.id, muted: true }, { "x-overhear-key": k });
  assert.equal((await mute(key)).status, 204);
  assert.equal((await mute(`${key}x`)).status, 403);
  const mine = await json<{ rooms: MyRoom[] }>(await get("/api/me/rooms"));
  assert.deepEqual(mine.rooms.map((r) => [r.roomId, r.participantId, r.host]), [[roomId, me.id, true]]);
});

test("deleting the account unlinks you: you stay in the room as a guest with your key", async (t) => {
  const { rooms, cookie, roomId, post } = await serve(t);
  const me = await json<Joined>(await post(`/api/rooms/${roomId}/join`, { name: "Ana" }, { cookie }));
  assert.equal((await post("/api/me", { delete: true }, { cookie })).status, 204);
  assert.equal(rooms.get(roomId)!.participants[0].userId, undefined);
  assert.ok(rooms.keyMatches(me.id, me.key));
  const again = await json<Joined>(await post(`/api/rooms/${roomId}/join`, { name: "Ana" }, { cookie }));
  assert.equal(again.userId, undefined, "a deleted account's cookie counts as a guest");
  assert.notEqual(again.id, me.id);
});

test("after a new session secret, rejoining or my key registers the new key, so it acts as you again", async (t) => {
  const { rooms, ana, cookie, roomId, post } = await serve(t);
  const me = await json<Joined>(await post(`/api/rooms/${roomId}/join`, { name: "Ana" }, { cookie }));
  const rotated = createSessions("z".repeat(32));
  const again = rooms.join(roomId, "Ana", undefined, { id: ana.id, key: (pid) => rotated.joinKey(roomId, pid, ana.id) });
  assert.equal(again.id, me.id);
  const k = rooms.keyOf(me.id)!;
  assert.notEqual(k, me.key);
  assert.ok(rooms.keyMatches(me.id, k));
  assert.deepEqual(rooms.keyFor(roomId, ana.id, (pid) => rotated.joinKey(roomId, pid, ana.id)), { participantId: me.id, key: k });
  assert.equal(rooms.keyFor(roomId, "someone-else", () => "x"), undefined);
});
