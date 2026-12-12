// Live room state over SSE. `me` is this browser's participant, once joined.
import { useEffect, useState } from "react";
import { API, type Participant, type RoomState } from "../shared/contract.ts";

export function useRoom(roomId: string, participantId: string | null) {
  const [room, setRoom] = useState<RoomState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = participantId ? `?participantId=${encodeURIComponent(participantId)}` : "";
    const es = new EventSource(API.events(roomId) + q);
    es.addEventListener("state", (e) => { setRoom(JSON.parse((e as MessageEvent).data)); setError(null); });
    es.onerror = () => { if (es.readyState === EventSource.CLOSED) setError("Room not found"); };
    return () => es.close();
  }, [roomId, participantId]);

  const me: Participant | null = room?.participants.find((p) => p.id === participantId) ?? null;
  return { room, me, error };
}
