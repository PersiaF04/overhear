import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRooms } from "../room.ts";
import { createJsonRoomStore, debouncedSaver, type RoomStore } from "./rooms.ts";
import type { RoomState } from "../../src/shared/contract.ts";

const root = mkdtempSync(join(tmpdir(), "overhear-rooms-"));
after(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
const fresh = () => join(root, `t${++n}`);
const quiet = () => {};

function seeded(dir: string) {
  const rooms = createRooms({ store: createJsonRoomStore(dir, quiet), saveDelayMs: 10_000 });
  const room = rooms.createRoom("Plan");
  const ana = rooms.join(room.id, "Ana");
  rooms.setListening(room.id, ana.id, true);
  rooms.addUtterance(room.id, "Ana", "let's build a todo app", ana.id);
  rooms.setAgent(room.id, { id: "scribe", name: "Scribe", role: "notes", state: "thinking", task: "Reading", updatedAt: 1 });
  rooms.setBuild(room.id, { status: "building", stage: "writing", repoSaving: true, changes: [{ id: "c", by: "Ana", text: "dark", at: 1, status: "queued" }] });
  rooms.setAccounts(room.id, { appKeys: [], serverDefaults: { vercel: false, github: false, builder: true }, github: { who: "ana", at: 1 } });
  rooms.flush();
  return { rooms, room, ana };
}

test("a new server on the same folder gets the room back", () => {
  const dir = fresh();
  const { room, ana } = seeded(dir);
  const again = createRooms({ store: createJsonRoomStore(dir, quiet) });
  const back = again.get(room.id)!;
  assert.equal(back.title, "Plan");
  assert.deepEqual(back.transcript.map((u) => u.text), ["let's build a todo app"]);
  assert.equal(back.participants[0].id, ana.id);
  assert.deepEqual(again.ids(), [room.id]);
});

test("running things are reset on load: nobody listens, agents idle, a build in flight failed", () => {
  const dir = fresh();
  const { room } = seeded(dir);
  const back = createRooms({ store: createJsonRoomStore(dir, quiet), now: () => 5 }).get(room.id)!;
  assert.equal(back.participants[0].listening, false);
  assert.equal(back.hostId, null);
  assert.deepEqual(back.agents.map((a) => [a.state, a.task]), back.agents.map(() => ["idle", undefined]));
  assert.equal(back.build.status, "failed");
  assert.equal(back.build.error, "the server restarted");
  assert.equal(back.build.repoSaving, false);
  assert.equal(back.build.changes![0].status, "failed");
  assert.equal(back.accounts, undefined);
});

test("join keys are never written to disk", () => {
  const dir = fresh();
  const { rooms, ana } = seeded(dir);
  const key = rooms.keyOf(ana.id)!;
  for (const f of readdirSync(dir)) assert.ok(!readFileSync(join(dir, f), "utf8").includes(key), f);
});

test("many changes inside the delay make one write; flush writes it now", () => {
  const saves: string[] = [];
  const store: RoomStore = { loadAll: () => [], save: (r) => void saves.push(`${r.id}@${r.version}`), remove: () => {} };
  const rooms = createRooms({ store, saveDelayMs: 10_000 });
  const room = rooms.createRoom();
  for (let i = 0; i < 5; i++) rooms.addNotes(room.id, []);
  assert.deepEqual(saves, []);
  rooms.flush();
  assert.deepEqual(saves, [`${room.id}@5`]);
  rooms.flush();
  assert.equal(saves.length, 1);
});

test("the debounced save fires on its own after the delay", async () => {
  const saves: RoomState[] = [];
  const s = debouncedSaver({ loadAll: () => [], save: (r) => void saves.push(r), remove: () => {} }, 5);
  s.schedule({ id: "A" } as RoomState);
  s.schedule({ id: "A" } as RoomState);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(saves.length, 1);
});

test("a corrupt file is skipped with one log line; the rest load", () => {
  const dir = fresh();
  const { room } = seeded(dir);
  writeFileSync(join(dir, "BROKE.json"), "{not json");
  const lines: string[] = [];
  const back = createRooms({ store: createJsonRoomStore(dir, (l) => lines.push(l)) });
  assert.ok(back.get(room.id));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /BROKE\.json/);
});

test("remove deletes the room's file; no temp files are left behind", () => {
  const dir = fresh();
  const { room } = seeded(dir);
  assert.deepEqual(readdirSync(dir), [`${room.id}.json`]);
  createJsonRoomStore(dir).remove(room.id);
  assert.deepEqual(readdirSync(dir), []);
});
