import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createRooms } from "./room.ts";
import { createRoutes } from "./routes.ts";
import { json, type Joined } from "./testing.ts";
import type { Note, RoomState, Utterance } from "../src/shared/contract.ts";

/** Sends the key a participant got at join, as the browser does (#54). */
function keyed(rooms: ReturnType<typeof createRooms>, body: unknown): Record<string, string> {
  const pid = (body as { participantId?: unknown } | null)?.participantId;
  return { "content-type": "application/json", "x-overhear-key": (typeof pid === "string" && rooms.keyOf(pid)) || "" };
}

async function start() {
  const rooms = createRooms();
  const routes = createRoutes({ rooms });
  const server = createServer((req, res) => void routes(req, res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (path: string, body: unknown) =>
    fetch(base + path, { method: "POST", headers: keyed(rooms, body), body: JSON.stringify(body) });
  const stop = () => { server.closeAllConnections(); server.close(); };
  return { rooms, base, post, stop };
}

test("routes: create, join, 400 on bad input, 404 on unknown room, 403 for non-host, 501 replay", async () => {
  const { base, post, stop } = await start();
  try {
    const { roomId } = await json<{ roomId: string }>(await post("/api/rooms", {}));
    const host = await json<Joined>(await post(`/api/rooms/${roomId}/join`, { name: "Ana" }));
    const guest = await json<Joined>(await post(`/api/rooms/${roomId}/join`, { name: "Ben" }));
    assert.equal((await post(`/api/rooms/${roomId}/join`, {})).status, 400);
    assert.equal((await post(`/api/rooms/${roomId}/listening`, { participantId: host.id, listening: "yes" })).status, 400);
    assert.equal((await post("/api/rooms/NOPE/join", { name: "x" })).status, 404);
    assert.equal((await fetch(`${base}/api/rooms/NOPE`)).status, 404);
    assert.equal((await post(`/api/rooms/${roomId}/settings`, { participantId: guest.id, approvalMode: "everyone" })).status, 403);
    assert.equal((await post(`/api/rooms/${roomId}/settings`, { participantId: host.id, approvalMode: "everyone" })).status, 204);
    assert.equal((await post(`/api/rooms/${roomId}/consent`, { participantId: host.id })).status, 204); // #119
    const u = await json<Utterance>(await post(`/api/rooms/${roomId}/utterances`, { participantId: host.id, text: "hey helper go" }));
    assert.equal(u.directive, true);
    assert.equal((await post(`/api/rooms/${roomId}/replay`, { script: "demo" })).status, 501);
    assert.equal((await post(`/api/rooms/${roomId}/nudge`, { participantId: host.id })).status, 503);
    const state = await json<RoomState>(await fetch(`${base}/api/rooms/${roomId}`));
    assert.equal(state.approvalMode, "everyone");
  } finally { stop(); }
});

test("SSE sends initial state and pushes changes", async () => {
  const { rooms, base, stop } = await start();
  const room = rooms.createRoom("t");
  const ac = new AbortController();
  try {
    const res = await fetch(`${base}/api/rooms/${room.id}/events`, { signal: ac.signal });
    assert.equal(res.headers.get("content-type"), "text/event-stream");
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    const first = dec.decode((await reader.read()).value);
    assert.match(first, /^event: state\ndata: /);
    assert.equal(JSON.parse(first.split("data: ")[1]).id, room.id);
    rooms.join(room.id, "Ana");
    const next = dec.decode((await reader.read()).value);
    assert.equal(JSON.parse(next.split("data: ")[1]).participants.length, 1);
  } finally { ac.abort(); stop(); }
});

test("closing a participant's last SSE stream clears their listening flag", async () => {
  const { rooms, base, stop } = await start();
  const room = rooms.createRoom("t");
  const ana = rooms.join(room.id, "Ana");
  rooms.setListening(room.id, ana.id, true);
  const ac = new AbortController();
  try {
    const res = await fetch(`${base}/api/rooms/${room.id}/events?participantId=${ana.id}`, { signal: ac.signal });
    await res.body!.getReader().read();
    ac.abort();
    for (let i = 0; i < 50 && rooms.get(room.id)!.participants[0].listening; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(rooms.get(room.id)!.participants[0].listening, false);
  } finally { stop(); }
});

test("#189: listening is per device; one device stopping or closing its stream leaves the other listening", async () => {
  const { rooms, base, post, stop } = await start();
  const room = rooms.createRoom("t");
  const ana = rooms.join(room.id, "Ana");
  const listening = () => rooms.get(room.id)!.participants[0].listening;
  const set = (deviceId: string, on: boolean) => post(`/api/rooms/${room.id}/listening`, { participantId: ana.id, listening: on, deviceId });
  const ac = new AbortController();
  try {
    assert.equal((await post(`/api/rooms/${room.id}/consent`, { participantId: ana.id })).status, 204); // #119
    assert.equal((await set("phone", true)).status, 204);
    assert.equal((await set("laptop", true)).status, 204);
    assert.equal((await set("phone", false)).status, 204);
    assert.equal(listening(), true, "the laptop is still listening");
    assert.equal((await set("phone", true)).status, 204);
    const res = await fetch(`${base}/api/rooms/${room.id}/events?participantId=${ana.id}&deviceId=phone`, { signal: ac.signal });
    await res.body!.getReader().read();
    const keep = await fetch(`${base}/api/rooms/${room.id}/events?participantId=${ana.id}&deviceId=laptop`);
    await keep.body!.getReader().read();
    ac.abort();
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(listening(), true, "closing the phone's stream leaves the laptop listening");
    assert.equal((await set("laptop", false)).status, 204);
    assert.equal(listening(), false);
    assert.equal((await post(`/api/rooms/${room.id}/listening`, { participantId: ana.id, listening: true, deviceId: 7 })).status, 400);
  } finally { stop(); }
});

test("#189: a closed stream clears its device's listening", async () => {
  const { rooms, base, post, stop } = await start();
  const room = rooms.createRoom("t");
  const ana = rooms.join(room.id, "Ana");
  const listening = () => rooms.get(room.id)!.participants[0].listening;
  const ac = new AbortController();
  try {
    const other = await fetch(`${base}/api/rooms/${room.id}/events?participantId=${ana.id}&deviceId=laptop`);
    await other.body!.getReader().read();
    await post(`/api/rooms/${room.id}/listening`, { participantId: ana.id, listening: true, deviceId: "phone" });
    const res = await fetch(`${base}/api/rooms/${room.id}/events?participantId=${ana.id}&deviceId=phone`, { signal: ac.signal });
    await res.body!.getReader().read();
    ac.abort();
    for (let i = 0; i < 50 && listening(); i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(listening(), false, "the phone's stream closed while the laptop's stays open");
  } finally { stop(); }
});

test("#189 review: a stream for a device that never listened can't clear someone's listening", async () => {
  const { rooms, base, stop } = await start();
  const room = rooms.createRoom("t");
  const ana = rooms.join(room.id, "Ana");
  rooms.setListening(room.id, ana.id, true);
  const ac = new AbortController();
  try {
    const own = await fetch(`${base}/api/rooms/${room.id}/events?participantId=${ana.id}`);
    await own.body!.getReader().read();
    const spoof = await fetch(`${base}/api/rooms/${room.id}/events?participantId=${ana.id}&deviceId=made-up`, { signal: ac.signal });
    await spoof.body!.getReader().read();
    ac.abort();
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(rooms.get(room.id)!.participants[0].listening, true);
  } finally { stop(); }
});

test("a malformed request target gets an error response, not a crash", async () => {
  const { base, stop } = await start();
  const { request } = await import("node:http");
  try {
    const status = await new Promise<number>((resolve, reject) => {
      const r = request(base, { path: "//[" }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
      r.on("error", reject);
      r.end();
    });
    assert.ok(status >= 400);
  } finally { stop(); }
});

test("routes: build is host only, 501 without a builder, 202 then 409 while running", async () => {
  const rooms = createRooms();
  const started: string[] = [];
  const routes = createRoutes({ rooms, build: async (id) => { started.push(id); rooms.setBuild(id, { status: "building" }); } });
  const server = createServer((req, res) => void routes(req, res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (path: string, body: unknown) => fetch(base + path, { method: "POST", headers: keyed(rooms, body), body: JSON.stringify(body) });
  try {
    const { roomId } = await json<{ roomId: string }>(await post("/api/rooms", {}));
    const host = await json<Joined>(await post(`/api/rooms/${roomId}/join`, { name: "Ana" }));
    const guest = await json<Joined>(await post(`/api/rooms/${roomId}/join`, { name: "Ben" }));
    assert.equal((await post(`/api/rooms/${roomId}/build`, { participantId: guest.id })).status, 403);
    assert.equal((await post(`/api/rooms/${roomId}/build`, { participantId: host.id })).status, 202);
    assert.deepEqual(started, [roomId]);
    assert.equal((await post(`/api/rooms/${roomId}/build`, { participantId: host.id })).status, 409);
  } finally { server.closeAllConnections(); server.close(); }
  const { post: p2, stop } = await start();
  try {
    const { roomId } = await json<{ roomId: string }>(await p2("/api/rooms", {}));
    const host = await json<Joined>(await p2(`/api/rooms/${roomId}/join`, { name: "Ana" }));
    assert.equal((await p2(`/api/rooms/${roomId}/build`, { participantId: host.id })).status, 501);
  } finally { stop(); }
});

test("routes: save to GitHub is host only, 409 unless live or while saving, 202, 501 without a saver", async () => {
  const rooms = createRooms();
  const saved: string[] = [];
  const routes = createRoutes({ rooms, saveRepo: async (id) => { saved.push(id); rooms.setBuild(id, { repoSaving: true }); } });
  const server = createServer((req, res) => void routes(req, res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (path: string, body: unknown) => fetch(base + path, { method: "POST", headers: keyed(rooms, body), body: JSON.stringify(body) });
  try {
    const { roomId } = await json<{ roomId: string }>(await post("/api/rooms", {}));
    const host = await json<Joined>(await post(`/api/rooms/${roomId}/join`, { name: "Ana" }));
    const guest = await json<Joined>(await post(`/api/rooms/${roomId}/join`, { name: "Ben" }));
    const gh = `/api/rooms/${roomId}/build/github`;
    assert.equal((await post(gh, { participantId: guest.id })).status, 403);
    assert.equal((await post(gh, { participantId: host.id })).status, 409);
    rooms.setBuild(roomId, { status: "live", url: "https://x" });
    assert.equal((await post(gh, { participantId: host.id })).status, 202);
    assert.deepEqual(saved, [roomId]);
    assert.equal((await post(gh, { participantId: host.id })).status, 409);
    assert.equal((await post(`/api/rooms/${roomId}/build`, { participantId: host.id })).status, 409, "no rebuild while saving");
    assert.equal((await post(`/api/rooms/${roomId}/saveRepo`, { participantId: host.id })).status, 404);
    assert.equal((await post(`/api/rooms/${roomId}/notes/github`, { participantId: host.id })).status, 404);
  } finally { server.closeAllConnections(); server.close(); }
  const { rooms: r2, post: p2, stop } = await start();
  try {
    const { roomId } = await json<{ roomId: string }>(await p2("/api/rooms", {}));
    const host = await json<Joined>(await p2(`/api/rooms/${roomId}/join`, { name: "Ana" }));
    r2.setBuild(roomId, { status: "live" });
    assert.equal((await p2(`/api/rooms/${roomId}/build/github`, { participantId: host.id })).status, 501);
  } finally { stop(); }
});

test("POST /tts: members only, 501 without a voice, mp3 or the sidecar's wav with one", async () => {
  const rooms = createRooms(); const r = rooms.createRoom("V"); const me = rooms.join(r.id, "Ana");
  let speak: ((t: string) => Promise<Buffer | null>) | undefined = async () => null;
  const srv = createServer(createRoutes({ rooms, get speak() { return speak; } }));
  await new Promise<void>((ok) => srv.listen(0, ok));
  const post = (body: unknown) => fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/rooms/${r.id}/tts`,
    { method: "POST", headers: keyed(rooms, body), body: JSON.stringify(body) });
  try {
    assert.equal((await post({ participantId: "nobody", text: "hi" })).status, 403);
    assert.equal((await post({ participantId: me.id, text: "hi" })).status, 501);
    speak = async () => Buffer.from([9]);
    const res = await post({ participantId: me.id, text: "hi" });
    assert.equal(res.headers.get("content-type"), "audio/mpeg");
    assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], [9]);
    speak = async () => Buffer.from("RIFF\0\0\0\0WAVE");
    assert.equal((await post({ participantId: me.id, text: "hi" })).headers.get("content-type"), "audio/wav");
  } finally { srv.close(); }
});

test("GET /build/preview serves the sandboxed page, 204 before any", async () => {
  const rooms = createRooms(); const r = rooms.createRoom("P"); const previews = new Map<string, string>();
  const srv = createServer(createRoutes({ rooms, previews })); await new Promise<void>((ok) => srv.listen(0, ok));
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}/api/rooms/${r.id}/build/preview`;
  try {
    assert.equal((await fetch(base)).status, 204);
    previews.set(r.id, "<html>hi</html>");
    const res = await fetch(base);
    assert.equal(await res.text(), "<html>hi</html>");
    assert.match(res.headers.get("content-security-policy")!, /sandbox/);
  } finally { srv.close(); }
});

test("POST /build/change, /build/change/:id, /build/undo reach the steer", async () => {
  const rooms = createRooms(); const r = rooms.createRoom("S"); const calls: string[] = [];
  const steer = {
    change: (_id: string, pid: string, text: string) => { calls.push(`change ${pid} ${text}`); return { id: "c1" }; },
    decide: (_id: string, cid: string, pid: string, d: string) => { calls.push(`decide ${cid} ${pid} ${d}`); },
    undo: (_id: string, pid: string) => { calls.push(`undo ${pid}`); },
  };
  const srv = createServer(createRoutes({ rooms, steer })); await new Promise<void>((ok) => srv.listen(0, ok));
  const post = (path: string, body: unknown) => fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/rooms/${r.id}/build/${path}`,
    { method: "POST", headers: keyed(rooms, body), body: JSON.stringify(body) });
  try {
    assert.equal((await post("change", { participantId: "p", text: "dark" })).status, 201);
    assert.equal((await post("change/c1", { participantId: "p", decision: "apply" })).status, 202);
    assert.equal((await post("change/c1", { participantId: "p", decision: "maybe" })).status, 400);
    assert.equal((await post("undo", { participantId: "p" })).status, 202);
    assert.deepEqual(calls, ["change p dark", "decide c1 p apply", "undo p"]);
  } finally { srv.close(); }
});

test("POST /notes/:id edits and removes notes, validating kind and priority", async () => {
  const rooms = createRooms(); const r = rooms.createRoom("N"); const me = rooms.join(r.id, "Ana");
  rooms.addNotes(r.id, [{ id: "n1", kind: "idea", text: "x", at: 1 }]);
  const srv = createServer(createRoutes({ rooms })); await new Promise<void>((ok) => srv.listen(0, ok));
  const post = (body: unknown) => fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/rooms/${r.id}/notes/n1`,
    { method: "POST", headers: keyed(rooms, body), body: JSON.stringify(body) });
  try {
    assert.equal((await json<Note>(await post({ participantId: me.id, priority: "high" }))).priority, "high");
    assert.equal((await post({ participantId: me.id, priority: "urgent" })).status, 400);
    assert.equal((await post({ participantId: me.id, kind: "nope" })).status, 400);
    assert.equal((await post({ participantId: me.id, remove: true })).status, 204);
    assert.equal((await post({ participantId: me.id, text: "y" })).status, 404);
  } finally { srv.close(); }
});

test("#23: nudge says 409 while a replay plays, 202 otherwise", async () => {
  const { rooms, post, stop } = await start();
  try {
    let replaying = true; const nudged: string[] = [];
    rooms.setCoordinator({ onUtterance: () => {}, nudge: (r) => { if (replaying) return false; nudged.push(r); } });
    const { roomId } = await json<{ roomId: string }>(await post("/api/rooms", {}));
    const me = await json<Joined>(await post(`/api/rooms/${roomId}/join`, { name: "Ana" }));
    assert.equal((await post(`/api/rooms/${roomId}/nudge`, {})).status, 400);
    assert.equal((await post(`/api/rooms/${roomId}/nudge`, { participantId: "stranger" })).status, 403);
    const res = await post(`/api/rooms/${roomId}/nudge`, { participantId: me.id });
    assert.equal(res.status, 409);
    assert.match((await json<{ error: string }>(res)).error, /replay/);
    replaying = false;
    assert.equal((await post(`/api/rooms/${roomId}/nudge`, { participantId: me.id })).status, 202);
    assert.deepEqual(nudged, [roomId]);
  } finally { stop(); }
});

test("#54: acting as someone needs their join key; the public id alone is refused", async () => {
  const { base, post, stop } = await start();
  try {
    const { roomId } = await json<{ roomId: string }>(await post("/api/rooms", {}));
    const host = await json<Joined>(await post(`/api/rooms/${roomId}/join`, { name: "Ana" }));
    assert.equal(typeof host.key, "string");
    const state = await json<RoomState>(await fetch(`${base}/api/rooms/${roomId}`));
    assert.equal(state.hostId, host.id);
    assert.doesNotMatch(JSON.stringify(state), new RegExp(host.key));
    const spoof = (headers: Record<string, string>) => fetch(`${base}/api/rooms/${roomId}/settings`,
      { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ participantId: host.id, approvalMode: "everyone" }) });
    assert.equal((await spoof({})).status, 403);
    assert.equal((await spoof({ "x-overhear-key": "wrong" })).status, 403);
    const padded = await fetch(`${base}/api/rooms/${roomId}/settings`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ participantId: ` ${host.id} `, approvalMode: "everyone" }) });
    assert.equal(padded.status, 403);
    assert.equal((await spoof({ "x-overhear-key": host.key })).status, 204);
  } finally { stop(); }
});

test("routes: with a create token set, starting a room needs it (403 without or wrong); joining doesn't", async () => {
  const rooms = createRooms();
  const routes = createRoutes({ rooms, createToken: "s3cret" });
  const server = createServer((req, res) => void routes(req, res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const create = (token?: string) => fetch(`${base}/api/rooms`, { method: "POST", body: "{}", headers: token ? { "x-overhear-create-token": token } : {} });
  try {
    assert.equal((await create()).status, 403);
    assert.equal((await create("wrong")).status, 403);
    const ok = await create("s3cret");
    assert.equal(ok.status, 201);
    const { roomId } = await ok.json() as { roomId: string };
    const join = await fetch(`${base}/api/rooms/${roomId}/join`, { method: "POST", body: JSON.stringify({ name: "Ana" }) });
    assert.equal(join.status, 200);
  } finally { server.closeAllConnections(); server.close(); }
});
