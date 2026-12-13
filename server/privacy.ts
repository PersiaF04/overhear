// Recording consent, retention, delete and export (#119, docs/privacy.md).
import type { RoomState } from "../src/shared/contract.ts";
import { RoomError, type Rooms } from "./room.ts";

const DAY = 86_400_000;

/** OVERHEAR_RETENTION_DAYS: days a quiet room is kept; anything not a whole number >= 1 means 30. */
export function serverRetentionDays(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.OVERHEAR_RETENTION_DAYS);
  return Number.isInteger(n) && n >= 1 ? n : 30;
}

/** 403 unless this person accepted that the room turns speech into text. */
export function mustConsent(room: RoomState, participantId: string): void {
  const p = room.participants.find((x) => x.id === participantId);
  if (!p) throw new RoomError(400, "unknown participant");
  if (!p.consentedAt) throw new RoomError(403, "accept that this room turns what you say into text first");
}

type Body = Record<string, unknown>;

/** POST handlers for consent, privacy and delete; `who` returns the participantId (the key check already proved it). */
export function privacyActions(rooms: Rooms, who: (b: Body) => string, now: () => number = Date.now) {
  const host = (id: string, b: Body) => {
    if (rooms.get(id)?.hostId !== who(b)) throw new RoomError(403, "only the host can change privacy or delete");
  };
  return {
    consent(id: string, b: Body) {
      const pid = who(b);
      rooms.update(id, (room) => {
        const p = room.participants.find((x) => x.id === pid);
        if (!p) throw new RoomError(400, "unknown participant");
        p.consentedAt ??= now();
      });
    },
    privacy(id: string, b: Body) {
      host(id, b);
      const days = b.retentionDays, max = serverRetentionDays();
      if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > max) {
        throw new RoomError(400, `retentionDays must be a whole number from 1 to ${max}`);
      }
      rooms.update(id, (room) => { room.retentionDays = days; });
    },
    delete(id: string, b: Body) {
      host(id, b);
      if (b.what === "room") return rooms.removeRoom(id);
      if (b.what !== "transcript") throw new RoomError(400, "what must be transcript or room");
      rooms.update(id, (room) => {
        room.transcript.splice(0);
        for (const p of room.proposals) p.basedOn = [];
        room.build.brief = undefined; // the brief quotes what was said
      });
      rooms.saveNow(id); // on disk before the 204, or a crash would bring the lines back

    },
  };
}

/** The room as a member downloads it: RoomState already holds no keys or tokens. */
export function exportRoom(rooms: Rooms, roomId: string, participantId: string | null, key: string | undefined): RoomState {
  const room = rooms.get(roomId);
  if (!room) throw new RoomError(404, "room not found");
  const pid = participantId?.trim() ?? "";
  if (!room.participants.some((p) => p.id === pid) || !rooms.keyMatches(pid, key)) throw new RoomError(403, "join the room first");
  return room;
}

/** Deletes every room quiet for longer than its retentionDays; returns the ids removed. */
export function sweepExpired(rooms: Rooms, now: () => number = Date.now): string[] {
  const t = now(), max = serverRetentionDays(), gone: string[] = [];
  for (const room of rooms.list()) {
    // A room from before #119 has no clock yet: start it now rather than delete it on sight.
    room.lastActivityAt ??= t;
    const days = Math.min(room.retentionDays ?? max, max);
    if (t - room.lastActivityAt <= days * DAY) continue;
    // One room that can't be deleted now (disk busy) is logged and retried next hour; the rest still go.
    try { rooms.removeRoom(room.id); gone.push(room.id); } catch (e) { console.error(`retention: couldn't delete room ${room.id}:`, e); }
  }
  return gone;
}

/** Runs the sweep every hour (unref'd, so it never keeps the process alive); returns stop. */
/** One shot data whose room is gone (a restart, or a delete that failed half-way) goes once it is older than the server's retention. */
export function sweepOrphanData(store: { apps(): { app: string; savedAt: number }[]; drop(app: string): void }, rooms: Rooms, now: () => number = Date.now): string[] {
  const cutoff = now() - serverRetentionDays() * DAY;
  const gone = store.apps().filter((a) => !rooms.get(a.app) && a.savedAt < cutoff).map((a) => a.app);
  for (const app of gone) store.drop(app);
  return gone;
}

/** `also` runs after each sweep (index.ts: sweepOrphanData). */
export function startRetention(rooms: Rooms, opts: { everyMs?: number; now?: () => number; also?: () => void } = {}): () => void {
  const timer = setInterval(() => {
    try { sweepExpired(rooms, opts.now); opts.also?.(); } catch (e) { console.error("retention sweep failed:", e); }
  }, opts.everyMs ?? 3_600_000);
  timer.unref();
  return () => clearInterval(timer);
}
