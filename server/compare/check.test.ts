import { test } from "node:test";
import assert from "node:assert/strict";
import type { EngineMode, UsageLine } from "../../src/shared/contract.ts";
import { checkModes } from "./check.ts";

const line = (engine: EngineMode, agent: string, runs: number, skipped = 0): UsageLine =>
  ({ agent, engine, runs, skipped, inputChars: 0, outputChars: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });
// The fake-model demo run measured on 2026-12-17: ai 27 calls, lean 12 with 14 gate skips.
const ai = [line("ai", "scribe", 8), line("ai", "sketcher", 10), line("ai", "architect", 8), line("ai", "recap", 1)];
const lean = [line("lean", "scribe", 8), line("lean", "sketcher", 2, 8), line("lean", "architect", 2, 6)];

test("#234: a healthy fake-model run of both modes passes", () => {
  assert.deepEqual(checkModes([{ engine: "ai", lines: ai }, { engine: "lean", lines: lean }]), []);
});

test("#234: each way the toggle could quietly break is named", () => {
  assert.deepEqual(checkModes([{ engine: "ai", lines: ai }]), ["both modes must run"]);
  const broken = checkModes([
    { engine: "ai", lines: [line("ai", "scribe", 0), line("ai", "sketcher", 3, 1)] },
    { engine: "lean", lines: [line("lean", "scribe", 2), line("lean", "sketcher", 5), line("lean", "recap", 1)] },
  ]);
  assert.deepEqual(broken, [
    "ai: the Scribe never ran", "ai: the architect never ran", "ai: the lean gate skipped runs in full mode",
    "lean: the gate skipped nothing", "lean: 8 model calls, not fewer than ai's 3", "lean: the recap called the model instead of using its template",
  ]);
});
