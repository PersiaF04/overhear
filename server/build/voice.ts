// #212: who a spoken line is for. "Engineer, …" goes to the builder and never to the drawing agents;
// "Helper, …" and everything else go to the agents as before (docs/build-steering.md).
import { addressedTo, type RoomState } from "../../src/shared/contract.ts";
import type { Coordinator } from "../ports.ts";
import { voiceChange } from "./steer.ts";

export interface VoiceDeps {
  rooms: { get(roomId: string): RoomState | undefined };
  steer: { change(roomId: string, participantId: string, text: string): unknown };
}

export function routeByName(inner: Coordinator, { rooms, steer }: VoiceDeps): Coordinator {
  return {
    nudge: (roomId) => inner.nudge(roomId),
    onUtterance(roomId, u) {
      if (addressedTo(u.text)?.role !== "engineer") return inner.onUtterance(roomId, u);
      const text = voiceChange(u.text); const room = rooms.get(roomId);
      if (!text || u.ignored || !room || room.build.status === "idle" || !room.participants.some((p) => p.id === u.speakerId)) return;
      // A claimed shared-mic voice steers as that voice, not as its claimer: a mic can't prove who spoke (#104).
      try { steer.change(roomId, u.voiceId ?? u.speakerId, text); } catch { /* not steerable now (capped, saving) */ }
    },
  };
}
