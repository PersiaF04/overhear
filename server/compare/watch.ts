// What scripts/compare-engines.ts reads off a room while the demo plays (#226). Pure, so it is tested here.
import type { RoomState, SkeletonElement } from "../../src/shared/contract.ts";
import type { DemoScript } from "../replay/demo.ts";
import { DONE_MS, INTERRUPTED_MS } from "../replay/player.ts";

/** An agent still at work: the run isn't over while any is. */
export const busy = (room: Pick<RoomState, "agents">) => room.agents.some((a) => ["thinking", "drawing", "interrupted"].includes(a.state));

/** Pending drawing cards, which the script approves as the host so later turns revise them, as a team would. */
export const toApprove = (room: Pick<RoomState, "proposals">) => room.proposals.filter((p) => p.status === "pending" && p.elements.length).map((p) => p.id);

/** The approved drawings in their final version, with their elements from the canvas. */
export function drawingsOf(room: Pick<RoomState, "drawings" | "canvas">): { title: string; agentId: string; elements: SkeletonElement[] }[] {
  return (room.drawings ?? []).map((d) => ({ title: d.title, agentId: d.agentId, elements: room.canvas.filter((e) => e.id && d.elementIds.includes(e.id)) }));
}

/** When the recorded replay is done: its last line or agent event, plus the time the player takes to show the result. */
export const replayEndMs = (s: Pick<DemoScript, "lines" | "events">) => Math.max(...s.lines.map((l) => l.at), ...s.events.map((e) => e.at + INTERRUPTED_MS + DONE_MS));
