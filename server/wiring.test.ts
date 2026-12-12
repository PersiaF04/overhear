import { test } from "node:test";
import assert from "node:assert/strict";
import { gateCoordinator } from "./wiring.ts";

test("gate drops events for paused rooms only", () => {
  const seen: string[] = [];
  const g = gateCoordinator({ onUtterance: (r) => seen.push("u:" + r), nudge: (r) => seen.push("n:" + r) }, (r) => r === "busy");
  g.onUtterance("busy", {} as never); g.nudge("busy");
  g.onUtterance("free", {} as never); g.nudge("free");
  assert.deepEqual(seen, ["u:free", "n:free"]);
});
