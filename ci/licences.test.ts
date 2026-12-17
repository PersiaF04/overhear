import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fromNpm, fromPip, permitted, violations, type Policy } from "./licences.ts";

const allow = ["MIT", "Apache-2.0", "BSD-3-Clause", "Zlib"];

test("plain, OR and AND expressions", () => {
  assert.ok(permitted("MIT", allow));
  assert.ok(permitted("(MPL-2.0 OR Apache-2.0)", allow));
  assert.ok(permitted("(MIT AND Zlib)", allow));
  assert.ok(!permitted("(MIT AND GPL-3.0)", allow));
  assert.ok(permitted("BSD-3-Clause; MIT", allow));
});

test("allowed names with brackets match the classifiers pip reports", () => {
  assert.ok(permitted("ISC License; ISC License (ISCL)", ["ISC License", "ISC License (ISCL)"]));
  assert.ok(permitted("The Unlicense (Unlicense)", ["The Unlicense (Unlicense)"]));
  assert.ok(!permitted("ISC License; GPL-3.0", ["ISC License (ISCL)", "ISC License"]));
});

test("copyleft, non-commercial, guessed and unknown licences fail", () => {
  for (const l of ["GPL-3.0", "AGPL-3.0-only", "LGPL-2.1", "SSPL-1.0", "CC-BY-NC-4.0", "MIT*", "UNKNOWN", "UNLICENSED", ""]) {
    assert.ok(!permitted(l, allow), l);
  }
});

test("reads both tools' JSON and names each failure; exceptions pass", () => {
  const deps = [
    ...fromNpm({ "@scope/a@1.0.0": { licenses: "MIT" }, "gpl-thing@2.0.0": { licenses: "GPL-3.0" }, "ours@0.0.0": { licenses: "UNLICENSED" } }),
    ...fromPip([{ Name: "numpy", Version: "2.0", License: "BSD-3-Clause" }, { Name: "mystery", Version: "1", License: "UNKNOWN" }]),
  ];
  assert.deepEqual(deps[0], { name: "@scope/a", version: "1.0.0", licence: "MIT" });
  const policy: Policy = { allow, exceptions: { ours: "our own private package" } };
  assert.deepEqual(violations(deps, policy), [
    'gpl-thing@2.0.0: licence "GPL-3.0" is not on the allow list in ci/licences.json',
    'mystery@1: licence "UNKNOWN" is not on the allow list in ci/licences.json',
  ]);
});

test("the policy file allows nothing copyleft or non-commercial, and every exception has a reason", () => {
  const policy: Policy = JSON.parse(readFileSync(new URL("./licences.json", import.meta.url), "utf8"));
  for (const l of policy.allow) assert.doesNotMatch(l, /GPL|SSPL|-NC|EUPL|OSL|CDDL|EPL|UNKNOWN|UNLICENSED/i, l);
  for (const [name, reason] of Object.entries(policy.exceptions)) assert.ok(reason.length > 20, `${name} needs a reason`);
});
