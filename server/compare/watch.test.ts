import { test } from "node:test";
import assert from "node:assert/strict";
import type { AgentStatus, Proposal, RoomState } from "../../src/shared/contract.ts";
import { SCRIPTS } from "../replay/demo.ts";
import { busy, drawingsOf, replayEndMs, toApprove } from "./watch.ts";

const agent = (state: AgentStatus["state"]): AgentStatus => ({ id: "a", name: "A", role: "", state, updatedAt: 0 });
const card = (id: string, status: Proposal["status"], n: number) => ({ id, status, elements: Array(n).fill({ type: "text", x: 0, y: 0 }) }) as Proposal;

test("watch: busy while any agent thinks, draws or was just interrupted", () => {
  assert.equal(busy({ agents: [agent("idle"), agent("waiting"), agent("listening")] }), false);
  for (const s of ["thinking", "drawing", "interrupted"] as const) assert.equal(busy({ agents: [agent("idle"), agent(s)] }), true);
});

test("watch: approves only pending cards that draw something", () => {
  assert.deepEqual(toApprove({ proposals: [card("p1", "pending", 2), card("p2", "approved", 2), card("p3", "pending", 0), card("p4", "superseded", 1)] }), ["p1"]);
});

test("watch: a drawing's final version is its elements on the canvas", () => {
  const room = { canvas: [{ type: "rectangle", id: "x", x: 0, y: 0 }, { type: "text", id: "y", x: 0, y: 0 }, { type: "text", x: 1, y: 1 }],
    drawings: [{ id: "d1", title: "Login", kind: "mockup", agentId: "sketcher", elementIds: ["y", "gone"], version: 2, proposalId: "p", updatedAt: 0 }] } as Pick<RoomState, "canvas" | "drawings">;
  assert.deepEqual(drawingsOf(room), [{ title: "Login", agentId: "sketcher", elements: [room.canvas[1]] }]);
  assert.deepEqual(drawingsOf({ canvas: [] }), []);
});

test("watch: the replay ends after its last line or agent result", () => {
  assert.equal(replayEndMs({ lines: [{ at: 5000, speaker: "A", text: "" }], events: [{ at: 1000, agentId: "scribe", task: "" }] }), 5300);
  assert.ok(replayEndMs(SCRIPTS.demo) >= Math.max(...SCRIPTS.demo.lines.map((l) => l.at)));
});
