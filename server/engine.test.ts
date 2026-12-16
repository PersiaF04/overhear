import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createRooms, RoomError } from "./room.ts";
import { createRoutes } from "./routes.ts";
import { json, type Joined } from "./testing.ts";
import { engineFor, serverEngine, withEngine } from "./engine.ts";
import type { RunInput } from "./ports.ts";

test("the server default is ai unless OVERHEAR_ENGINE=lean", () => {
  assert.equal(serverEngine({}), "ai");
  assert.equal(serverEngine({ OVERHEAR_ENGINE: "lean" }), "lean");
  assert.equal(serverEngine({ OVERHEAR_ENGINE: "LEAN" }), "ai");
  assert.equal(serverEngine({ OVERHEAR_ENGINE: "fast" }), "ai");
});

test("a room's own choice overrides the server default", () => {
  assert.equal(engineFor({}, {}), "ai");
  assert.equal(engineFor(undefined, { OVERHEAR_ENGINE: "lean" }), "lean");
  assert.equal(engineFor({}, { OVERHEAR_ENGINE: "lean" }), "lean");
  assert.equal(engineFor({ engine: "lean" }, {}), "lean");
  assert.equal(engineFor({ engine: "ai" }, { OVERHEAR_ENGINE: "lean" }), "ai");
});

test("every model call made for a room carries its engine", async () => {
  const seen: RunInput[] = [];
  const rooms: Record<string, { engine?: "ai" | "lean" }> = { A: { engine: "lean" }, B: {} };
  const run = withEngine(async (input) => { seen.push(input); return "ok"; }, (id) => rooms[id]);
  const base = { system: "s", prompt: "p", timeoutMs: 1 };
  await run({ ...base, roomId: "A" });
  await run({ ...base, roomId: "B" });
  await run(base);
  assert.deepEqual(seen.map((i) => i.engine), ["lean", serverEngine(), undefined]);
});

async function start() {
  const rooms = createRooms();
  const played: string[] = [];
  const routes = createRoutes({ rooms, replay: (id, script) => {
    if (script !== "demo") throw new RoomError(400, "unknown script"); // as index.ts does
    played.push(`${id}:${script}`);
  } });
  const server = createServer((req, res) => void routes(req, res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (path: string, body: { participantId?: string } & Record<string, unknown>) => fetch(base + path, {
    method: "POST", body: JSON.stringify(body),
    headers: { "content-type": "application/json", "x-overhear-key": (body.participantId && rooms.keyOf(body.participantId)) || "" },
  });
  const room = rooms.createRoom("t");
  const host = await json<Joined>(await post(`/api/rooms/${room.id}/join`, { name: "Ana" }));
  const guest = await json<Joined>(await post(`/api/rooms/${room.id}/join`, { name: "Ben" }));
  const stop = () => { server.closeAllConnections(); server.close(); };
  return { rooms, post, r: `/api/rooms/${room.id}`, id: room.id, host, guest, played, stop };
}

test("only the host can switch a room to lean and back; anything else is 400", async () => {
  const { rooms, post, r, id, host, guest, stop } = await start();
  try {
    assert.equal(rooms.get(id)!.engine, undefined); // no setting: today's behaviour
    assert.equal((await post(`${r}/engine`, { participantId: guest.id, engine: "lean" })).status, 403);
    assert.equal((await post(`${r}/engine`, { participantId: host.id, engine: "fast" })).status, 400);
    assert.equal((await post(`${r}/engine`, { participantId: host.id })).status, 400);
    assert.equal(rooms.get(id)!.engine, undefined);
    assert.equal((await post(`${r}/engine`, { participantId: host.id, engine: "lean" })).status, 204);
    assert.equal(engineFor(rooms.get(id)), "lean");
    assert.equal((await post(`${r}/engine`, { participantId: host.id, engine: "ai" })).status, 204);
    assert.equal(engineFor(rooms.get(id), { OVERHEAR_ENGINE: "lean" }), "ai");
  } finally { stop(); }
});

test("replay can set the engine first (host only); without it, replay is as before", async () => {
  const { rooms, post, r, id, host, guest, played, stop } = await start();
  try {
    assert.equal((await post(`${r}/replay`, { script: "demo" })).status, 202);
    assert.equal((await post(`${r}/replay`, { script: "demo", engine: "lean", participantId: guest.id })).status, 403);
    assert.equal((await post(`${r}/replay`, { script: "demo", engine: "turbo", participantId: host.id })).status, 400);
    assert.equal((await post(`${r}/replay`, { script: "nope", engine: "lean", participantId: host.id })).status, 400);
    assert.equal(rooms.get(id)!.engine, undefined, "an unknown script changes nothing");
    assert.equal((await post(`${r}/replay`, { script: "demo", engine: "lean", participantId: host.id })).status, 202);
    assert.deepEqual(played, [`${id}:demo`, `${id}:demo`]);
    assert.equal(rooms.get(id)!.engine, "lean");
  } finally { stop(); }
});
