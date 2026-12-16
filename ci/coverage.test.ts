import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("CI's coverage run uses the same test globs as npm test", () => {
  const globs = [...JSON.parse(read("package.json")).scripts.test.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(globs.length > 0);
  const workflow = read(".github/workflows/ci.yml");
  const run = workflow.slice(workflow.indexOf("--experimental-test-coverage"));
  for (const glob of globs) assert.ok(run.includes(`"${glob}"`), `${glob} missing from the coverage step in ci.yml`);
});

test("the coverage floor is a percentage", () => {
  const floor = Number(read("ci/coverage-floor.txt").trim());
  assert.ok(floor > 0 && floor <= 100, `ci/coverage-floor.txt: ${floor}`);
});
