import { test } from "node:test";
import assert from "node:assert/strict";
import { AGENT_NAMES, addressedTo } from "./contract.ts";

test("AGENT_NAMES: one row per role, each with a name, a job and lower-case variants that include the name", () => {
  assert.deepEqual(AGENT_NAMES.map((a) => a.role), ["helper", "engineer"]);
  for (const a of AGENT_NAMES) {
    assert.ok(a.name && a.does);
    assert.ok(a.variants.includes(a.name.toLowerCase()));
    assert.ok(a.variants.every((v) => v === v.toLowerCase()));
  }
  const all = AGENT_NAMES.flatMap((a) => a.variants);
  assert.equal(new Set(all).size, all.length, "no variant addresses two roles");
});

test("addressedTo: the first word, optionally after hey, with plurals and possessives", () => {
  const role = (t: string) => addressedTo(t)?.role;
  assert.equal(role("Engineer, make it dark"), "engineer");
  assert.equal(role("hey engineer build it"), "engineer");
  assert.equal(role("Hey, Engineers: deploy it"), "engineer");
  assert.equal(role("engineer’s turn: ship it"), "engineer");
  assert.equal(role("  Helper, draw the login screen"), "helper");
  assert.equal(role("hey helpers add a timeline"), "helper");
});

test("addressedTo: a name in the middle of a sentence, or a longer word, addresses no one", () => {
  assert.equal(addressedTo("we need an engineer for this"), undefined);
  assert.equal(addressedTo("the helper drew it"), undefined);
  assert.equal(addressedTo("engineering is hard"), undefined);
  assert.equal(addressedTo("helpful idea"), undefined);
  assert.equal(addressedTo(""), undefined);
});
