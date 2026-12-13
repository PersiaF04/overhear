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
  assert.equal(back.hostId, back.participants[0].id);
  assert.deepEqual(back.agents.map((a) => [a.state, a.task]), back.agents.map(() => ["idle", undefined]));
  assert.equal(back.build.status, "failed");
  assert.equal(back.build.error, "the server restarted");
  assert.equal(back.build.repoSaving, false);
  assert.equal(back.build.changes![0].status, "failed");
  assert.equal(back.accounts, undefined);
});

test("a build going live is saved at once, so a hard kill right after restores it live (no flush)", () => {
  const dir = fresh();
  const rooms = createRooms({ store: createJsonRoomStore(dir, quiet), saveDelayMs: 10_000 });
  const room = rooms.createRoom("Plan");
  rooms.setBuild(room.id, { status: "building" });
  rooms.setBuild(room.id, { status: "live", url: "/apps/x/", versions: [{ n: 1, url: "/apps/x/v/1/", at: 1 }] });
  const back = createRooms({ store: createJsonRoomStore(dir, quiet) }).get(room.id)!;
  assert.equal(back.build.status, "live");
  assert.equal(back.build.versions?.length, 1);
});

test("join keys are never written to disk, only their hashes", () => {
  const dir = fresh();
  const { rooms, ana } = seeded(dir);
  const key = rooms.keyOf(ana.id)!;
  for (const f of readdirSync(dir)) assert.ok(!readFileSync(join(dir, f), "utf8").includes(key), f);
  const hashes = JSON.parse(readFileSync(join(dir, readdirSync(dir).find((f) => f.endsWith(".keys.json"))!), "utf8"));
  assert.deepEqual(Object.keys(hashes), [ana.id]);
  assert.match(hashes[ana.id], /^[0-9a-f]{64}$/);
});

test("after a restart the host's key still works (host-only actions too); a wrong key doesn't", () => {
  const dir = fresh();
  const { rooms, room, ana } = seeded(dir);
  const key = rooms.keyOf(ana.id)!;
  const again = createRooms({ store: createJsonRoomStore(dir, quiet) });
  assert.equal(again.keyMatches(ana.id, key), true);
  assert.equal(again.keyMatches(ana.id, key.slice(1) + "x"), false);
  assert.equal(again.keyMatches(ana.id, undefined), false);
  assert.equal(again.keyOf(ana.id), undefined);
  again.setApprovalMode(room.id, ana.id, "everyone");
  assert.equal(again.get(room.id)!.approvalMode, "everyone");
  const ben = again.join(room.id, "Ben");
  assert.equal(again.get(room.id)!.hostId, ana.id);
  assert.equal(again.keyMatches(ben.id, again.keyOf(ben.id)), true);
});

test("many changes inside the delay make one write; flush writes it now", () => {
  const saves: string[] = [];
  const store: RoomStore = { loadAll: () => [], save: (r, k) => void saves.push(`${r.id}@${r.version}:${Object.keys(k).length}`), remove: () => {} };
  const rooms = createRooms({ store, saveDelayMs: 10_000 });
  const room = rooms.createRoom();
  for (let i = 0; i < 5; i++) rooms.addNotes(room.id, []);
  assert.deepEqual(saves, []);
  rooms.flush();
  assert.deepEqual(saves, [`${room.id}@5:0`]);
  rooms.flush();
  assert.equal(saves.length, 1);
});

test("the debounced save fires on its own after the delay", async () => {
  const saves: RoomState[] = [];
  const s = debouncedSaver({ loadAll: () => [], save: (r) => void saves.push(r), remove: () => {} }, () => ({}), 5);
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
  assert.deepEqual(readdirSync(dir).sort(), [`${room.id}.json`, `${room.id}.keys.json`]);
  createJsonRoomStore(dir).remove(room.id);
  assert.deepEqual(readdirSync(dir), []);
});

test("a keys file holding null (or junk) doesn't stop other rooms loading; its host slot opens again", () => {
  const dir = fresh();
  const a = seeded(dir);
  const store = createJsonRoomStore(dir, quiet);
  const b = createRooms({ store, saveDelayMs: 10_000, id: (k) => (k === "room" ? "ROOMB" : `b${Math.random()}`) });
  const bRoom = b.createRoom("B"); const bo = b.join(bRoom.id, "Bo"); b.flush();
  writeFileSync(join(dir, `${a.room.id}.keys.json`), "null");
  writeFileSync(join(dir, `${bRoom.id}.keys.json`), JSON.stringify({ ...JSON.parse(readFileSync(join(dir, `${bRoom.id}.keys.json`), "utf8")), x: 5, y: "zz" }));
  const again = createRooms({ store: createJsonRoomStore(dir, quiet) });
  assert.equal(again.keyMatches(bo.id, b.keyOf(bo.id)), true);
  assert.equal(again.get(bRoom.id)!.hostId, bo.id);
  assert.equal(again.get(a.room.id)!.hostId, null);
  assert.equal(again.keyMatches(a.ana.id, a.rooms.keyOf(a.ana.id)), false);
});

test("a missing keys file: the old host can't prove who they are, so the next to join becomes host", () => {
  const dir = fresh();
  const { room } = seeded(dir);
  rmSync(join(dir, `${room.id}.keys.json`));
  const lines: string[] = [];
  const again = createRooms({ store: createJsonRoomStore(dir, (l) => lines.push(l)) });
  const zed = again.join(room.id, "Zed");
  assert.equal(again.get(room.id)!.hostId, zed.id);
  assert.equal(lines.length, 1);
});

test("a failed save stays pending and is written by the next flush", () => {
  let broken = true; const saves: number[] = [];
  const store: RoomStore = { loadAll: () => [], save: (r) => { if (broken) throw new Error("disk full"); saves.push(r.version); }, remove: () => {} };
  const s = debouncedSaver(store, () => ({}), 10_000, quiet);
  s.schedule({ id: "A", version: 3 } as RoomState);
  s.flush();
  assert.deepEqual(saves, []);
  broken = false;
  s.flush();
  assert.deepEqual(saves, [3]);
});
