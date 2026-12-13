import type { Coordinator, RunModel } from "./ports.ts";

/** Passes events to the coordinator except muted voices and rooms where a replay is playing. */
export function gateCoordinator(inner: Coordinator, paused: (roomId: string) => boolean): Coordinator {
  return {
    onUtterance: (roomId, u) => { if (!paused(roomId) && !u.ignored) inner.onUtterance(roomId, u); },
    nudge: (roomId) => { if (paused(roomId)) return false; inner.nudge(roomId); return true; },
  };
}

/** Runs at most `max` model calls at once; the rest wait their turn (each `claude` process is heavy on memory). */
export function limitConcurrency(run: RunModel, max: number): RunModel {
  let active = 0;
  const queue: Array<() => void> = [];
  // A slot is taken synchronously on admission and handed straight to the next waiter on release.
  const release = () => { const go = queue.shift(); if (go) go(); else active--; };
  return (input) => new Promise<void>((go) => { if (active < max) { active++; go(); } else queue.push(go); })
    .then(() => run(input).finally(release));
}
