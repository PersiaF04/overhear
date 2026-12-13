import { test } from "node:test";
import assert from "node:assert/strict";
import { FAKE_PAGE, runFake } from "./fakeModel.ts";
import { BUILD_SYSTEM, extractHtml } from "../build/builder.ts";
import { parseOutput, AGENTS } from "./agents.ts";
import { pickRunModel } from "./runApi.ts";

test("fake model returns a valid page for builds and a valid empty turn for agents", async () => {
  assert.equal(extractHtml(await runFake({ system: BUILD_SYSTEM, prompt: "x", timeoutMs: 1 })), FAKE_PAGE);
  const raw = await runFake({ system: "You are the notes agent.", prompt: "x", timeoutMs: 1 });
  assert.deepEqual(parseOutput(AGENTS[0], raw), { type: "none" });
});

test("OVERHEAR_MODEL=fake picks the fake model", () => {
  assert.equal(pickRunModel({ OVERHEAR_MODEL: "fake" }), runFake);
});
