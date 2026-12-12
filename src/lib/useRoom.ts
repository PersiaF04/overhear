// Live room state over SSE, with polling as a fallback. `me` is this browser's participant, once joined.
// Some tunnels and proxies (e.g. Cloudflare quick tunnels) hold back event streams, so if no state has
// arrived over SSE within a few seconds the room is also fetched every 1.5 s. Newer versions always win.
import { useEffect, useState } from "react";
import { API, type Participant, type RoomState } from "../shared/contract.ts";

const SSE_GRACE_MS = 3000;
const POLL_MS = 1500;

export function useRoom(roomId: string, participantId: string | null) {
  const [room, setRoom] = useState<RoomState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    let streamed = false;
    let poll: ReturnType<typeof setInterval> | undefined;
    const accept = (next: RoomState) => {
      if (!alive) return;
      setRoom((cur) => (cur && cur.version >= next.version ? cur : next));
      setError(null);
    };

    const q = participantId ? `?participantId=${encodeURIComponent(participantId)}` : "";
    const es = new EventSource(API.events(roomId) + q);
    es.addEventListener("state", (e) => {
      streamed = true; // once polling has started it keeps going: a buffering proxy may release one burst then stall
      accept(JSON.parse((e as MessageEvent).data));
    });
    es.onerror = () => { if (es.readyState === EventSource.CLOSED && !poll) setError("Room not found"); };

    const fetchOnce = async () => {
      try {
        const res = await fetch(API.room(roomId));
        if (res.status === 404) { if (alive) setError("Room not found"); return; }
        if (res.ok) accept(await res.json());
      } catch { /* network blip: try again next tick */ }
    };
    const grace = setTimeout(() => {
      if (streamed) return;
      void fetchOnce();
      poll = setInterval(fetchOnce, POLL_MS);
    }, SSE_GRACE_MS);

    return () => { alive = false; es.close(); clearTimeout(grace); clearInterval(poll); };
  }, [roomId, participantId]);

  const me: Participant | null = room?.participants.find((p) => p.id === participantId) ?? null;
  return { room, me, error };
}
