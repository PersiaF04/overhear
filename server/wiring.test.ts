import { test } from "node:test";
import assert from "node:assert/strict";
import { gateCoordinator, limitConcurrency } from "./wiring.ts";

test("gate drops events for paused rooms only", () => {
  const seen: string[] = [];
  const g = gateCoordinator({ onUtterance: (r) => { seen.push("u:" + r); }, nudge: (r) => { seen.push("n:" + r); } }, (r) => r === "busy");
  g.onUtterance("busy", {} as never); g.nudge("busy");
  g.onUtterance("free", {} as never); g.nudge("free");
  assert.deepEqual(seen, ["u:free", "n:free"]);
});

test("limitConcurrency never runs more than max calls at once", async () => {
  let live = 0, peak = 0;
  const slow = async () => { live++; peak = Math.max(peak, live); await new Promise((r) => setTimeout(r, 5)); live--; return "ok"; };
  const run = limitConcurrency(slow, 1);
  const out = await Promise.all([1, 2, 3].map(() => run({ system: "", prompt: "", timeoutMs: 1 })));
  assert.deepEqual(out, ["ok", "ok", "ok"]);
  assert.equal(peak, 1);
});

test("gate drops ignored (muted) lines", () => {
  const seen: string[] = [];
  const g = gateCoordinator({ onUtterance: (_r, u) => seen.push(u.text), nudge: () => {} }, () => false);
  g.onUtterance("r", { text: "muted", ignored: true } as never);
  g.onUtterance("r", { text: "heard", ignored: false } as never);
  assert.deepEqual(seen, ["heard"]);
});
