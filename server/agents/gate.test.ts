import { test } from "node:test";
import assert from "node:assert/strict";
import { drawable } from "./gate.ts";

test("gate: UI words wake the Sketcher, system words the Architect", () => {
  assert.ok(drawable("sketcher", ["lunch?", "The LOGIN Screen needs two buttons"]));
  assert.ok(drawable("sketcher", ["a landing  page first"]));
  assert.ok(drawable("architect", ["the API writes to a queue"]));
  assert.ok(drawable("architect", ["first we check auth, then we save"]));
  assert.ok(!drawable("architect", ["The login screen needs two buttons"]));
});

test("gate: small talk and partial words don't count; Scribe is never gated", () => {
  const chat = ["Shall we get lunch?", "I liked the cafe yesterday", "Ha, sure"];
  assert.ok(!drawable("sketcher", chat));
  assert.ok(!drawable("architect", chat));
  assert.ok(!drawable("sketcher", ["the tablet in the cardboard box", "listen, I'm informed"]), "tab, card, list, form inside words");
  assert.ok(!drawable("architect", ["rapid stepping", "authentic"]), "api, step, auth inside words");
  assert.ok(!drawable("sketcher", []));
  assert.ok(drawable("scribe", chat));
});
