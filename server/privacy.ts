// Recording consent, retention, delete and export (#119, docs/privacy.md).
import type { RoomState } from "../src/shared/contract.ts";
import { RoomError, type Rooms } from "./room.ts";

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
