import type { Coordinator } from "./ports.ts";

/** Passes events to the coordinator except for rooms where a replay is playing. */
export function gateCoordinator(inner: Coordinator, paused: (roomId: string) => boolean): Coordinator {
  return {
    onUtterance: (roomId, u) => { if (!paused(roomId)) inner.onUtterance(roomId, u); },
    nudge: (roomId) => { if (!paused(roomId)) inner.nudge(roomId); },
  };
}
