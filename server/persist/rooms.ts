// Rooms survive a restart (#94 step 1): RoomState saved as one JSON file per room, behind RoomStore so a database can replace it.
// Join keys are never saved, only their SHA-256 hashes (<id>.keys.json), so browsers keep their key and stay themselves after a restart.
// Connected accounts (accounts.ts) are never saved: hosts reconnect them after a restart.
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RoomState } from "../../src/shared/contract.ts";

/** participantId -> SHA-256 hex of that person's join key. */
export type KeyHashes = Record<string, string>;
export interface Saved { room: RoomState; keyHashes: KeyHashes }

export interface RoomStore {
  loadAll(): Saved[];
  save(room: RoomState, keyHashes: KeyHashes): void;
  remove(roomId: string): void;
}

const safe = (roomId: string) => roomId.replace(/[^A-Za-z0-9_-]/g, "");
const HASH = /^[0-9a-f]{64}$/;
/** Only well-formed entries: anything else (null, an array, a number) counts as no key, so that person joins again. */
function validHashes(v: unknown): KeyHashes {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === "string" && HASH.test(e[1])));
}

/** data/rooms/<id>.json; each write goes to a temp file first, then a rename, so a crash never leaves half a room. */
export function createJsonRoomStore(dir: string, log: (line: string) => void = console.warn): RoomStore {
  const file = (roomId: string, ext = "json") => join(dir, `${safe(roomId)}.${ext}`);
  const atomic = (f: string, text: string) => { const tmp = `${f}.${process.pid}.tmp`; writeFileSync(tmp, text); renameSync(tmp, f); };
  return {
    loadAll() {
      let names: string[];
      try { names = readdirSync(dir).filter((n) => n.endsWith(".json") && !n.endsWith(".keys.json")); } catch { return []; }
      const out: Saved[] = [];
      for (const n of names) {
        try {
          const room = JSON.parse(readFileSync(join(dir, n), "utf8")) as RoomState;
          if (typeof room?.id !== "string" || !Array.isArray(room.participants)) throw new Error("not a room");
          let keyHashes: KeyHashes = {};
          try { keyHashes = validHashes(JSON.parse(readFileSync(file(room.id, "keys.json"), "utf8"))); }
          catch (e) { log(`rooms: ${room.id} has no usable keys file, so everyone joins again (${(e as Error).message})`); }
          out.push({ room, keyHashes });
        } catch (e) { log(`rooms: skipped ${n} (${(e as Error).message})`); }
      }
      return out;
    },
    save(room, keyHashes) {
      mkdirSync(dir, { recursive: true });
      atomic(file(room.id, "keys.json"), JSON.stringify(keyHashes));
      atomic(file(room.id), JSON.stringify(room));
    },
    remove(roomId) { rmSync(file(roomId), { force: true }); rmSync(file(roomId, "keys.json"), { force: true }); },
  };
}

/** A loaded room as it should look after a restart: nobody is listening, nothing is running, and accounts are recomputed by the vault. */
export function restored(room: RoomState, now: number): RoomState {
  for (const p of room.participants) p.listening = false;
  for (const a of room.agents) Object.assign(a, { state: "idle", task: undefined, updatedAt: now });
  const b = room.build;
  if (b.status === "building" || b.status === "deploying") Object.assign(b, { status: "failed", error: "the server restarted", stage: undefined, step: undefined });
  b.repoSaving = false;
  for (const c of b.changes ?? []) if (c.status === "queued" || c.status === "applying") c.status = "failed";
  delete room.accounts;
  return room;
}

/** Coalesces saves: one write per room per `delay` ms, however many changes. flush() writes everything pending now (on shutdown). */
export function debouncedSaver(store: RoomStore, keyHashes: (room: RoomState) => KeyHashes, delay = 500, log: (line: string) => void = console.warn) {
  const pending = new Map<string, { room: RoomState; timer: ReturnType<typeof setTimeout> }>();
  const arm = (roomId: string, ms: number) => { const t = setTimeout(() => write(roomId), ms); t.unref?.(); return t; };
  // A failed write stays pending: it is retried (10x slower, so a full disk doesn't flood the log) and by flush().
  const write = (roomId: string) => {
    const p = pending.get(roomId);
    if (!p) return;
    clearTimeout(p.timer);
    try { store.save(p.room, keyHashes(p.room)); pending.delete(roomId); }
    catch (e) { log(`rooms: couldn't save ${roomId}, will retry (${(e as Error).message})`); p.timer = arm(roomId, delay * 10); }
  };
  return {
    schedule(room: RoomState) {
      const p = pending.get(room.id);
      if (p) { p.room = room; return; }
      pending.set(room.id, { room, timer: arm(room.id, delay) });
    },
    flush() { for (const roomId of [...pending.keys()]) write(roomId); },
    /** #119: forgets a pending save (the room was deleted), so it isn't written back. */
    cancel(roomId: string) { const p = pending.get(roomId); if (p) clearTimeout(p.timer); pending.delete(roomId); },
    /** Writes this room now: used when a build goes live, so a hard kill right after can't restore it as failed. */
    now(room: RoomState) { this.schedule(room); write(room.id); },
  };
}
