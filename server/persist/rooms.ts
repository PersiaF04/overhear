// Rooms survive a restart (#94 step 1): RoomState saved as one JSON file per room, behind RoomStore so a database can replace it.
// Never saved: participant join keys (room.ts) and connected accounts (accounts.ts). After a restart people join again and hosts reconnect.
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RoomState } from "../../src/shared/contract.ts";

export interface RoomStore {
  loadAll(): RoomState[];
  save(room: RoomState): void;
  remove(roomId: string): void;
}

const safe = (roomId: string) => roomId.replace(/[^A-Za-z0-9_-]/g, "");

/** data/rooms/<id>.json; each write goes to a temp file first, then a rename, so a crash never leaves half a room. */
export function createJsonRoomStore(dir: string, log: (line: string) => void = console.warn): RoomStore {
  const file = (roomId: string) => join(dir, `${safe(roomId)}.json`);
  return {
    loadAll() {
      let names: string[];
      try { names = readdirSync(dir).filter((n) => n.endsWith(".json")); } catch { return []; }
      const out: RoomState[] = [];
      for (const n of names) {
        try {
          const room = JSON.parse(readFileSync(join(dir, n), "utf8")) as RoomState;
          if (typeof room?.id !== "string" || !Array.isArray(room.participants)) throw new Error("not a room");
          out.push(room);
        } catch (e) { log(`rooms: skipped ${n} (${(e as Error).message})`); }
      }
      return out;
    },
    save(room) {
      mkdirSync(dir, { recursive: true });
      const tmp = `${file(room.id)}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(room));
      renameSync(tmp, file(room.id));
    },
    remove(roomId) { rmSync(file(roomId), { force: true }); },
  };
}

/** A loaded room as it should look after a restart: nobody is listening, nothing is running, and accounts are recomputed by the vault. */
export function restored(room: RoomState, now: number): RoomState {
  for (const p of room.participants) p.listening = false;
  // Join keys are gone, so the old host can't prove who they are: the first person to join again becomes host, as in a new room.
  room.hostId = null;
  for (const a of room.agents) Object.assign(a, { state: "idle", task: undefined, updatedAt: now });
  const b = room.build;
  if (b.status === "building" || b.status === "deploying") Object.assign(b, { status: "failed", error: "the server restarted", stage: undefined, step: undefined });
  b.repoSaving = false;
  for (const c of b.changes ?? []) if (c.status === "queued" || c.status === "applying") c.status = "failed";
  delete room.accounts;
  return room;
}

/** Coalesces saves: one write per room per `delay` ms, however many changes. flush() writes everything pending now (on shutdown). */
export function debouncedSaver(store: RoomStore, delay = 500, log: (line: string) => void = console.warn) {
  const pending = new Map<string, { room: RoomState; timer: ReturnType<typeof setTimeout> }>();
  const write = (roomId: string) => {
    const p = pending.get(roomId);
    if (!p) return;
    clearTimeout(p.timer);
    pending.delete(roomId);
    try { store.save(p.room); } catch (e) { log(`rooms: couldn't save ${roomId} (${(e as Error).message})`); }
  };
  return {
    schedule(room: RoomState) {
      const p = pending.get(room.id);
      if (p) { p.room = room; return; }
      const timer = setTimeout(() => write(room.id), delay);
      timer.unref?.();
      pending.set(room.id, { room, timer });
    },
    flush() { for (const roomId of [...pending.keys()]) write(roomId); },
  };
}
