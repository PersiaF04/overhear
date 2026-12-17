import { test } from "node:test";
import assert from "node:assert/strict";
import { speakerLabel } from "./speakerLabel.ts";
import type { Participant } from "../../shared/contract.ts";

const people = [{ id: "a", name: "Ana" }, { id: "s2", name: "Speaker 2", kind: "shared-mic-speaker" }] as Participant[];

test("lean rooms label a browser mic's lines as that person's session", () => {
  assert.equal(speakerLabel({ engine: "lean", participants: people }, "a", "Ana"), "Ana's session");
});

test("full rooms, shared-mic voices and the replay voice keep their own name", () => {
  assert.equal(speakerLabel({ engine: "ai", participants: people }, "a", "Ana"), "Ana");
  assert.equal(speakerLabel({ engine: "lean", participants: people }, "s2", "Speaker 2"), "Speaker 2");
  assert.equal(speakerLabel({ engine: "lean", participants: people }, "replay", "Replay"), "Replay");
});
